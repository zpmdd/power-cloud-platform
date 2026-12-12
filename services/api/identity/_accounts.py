"""独立的 SQLite 账号库，仅用于本机虚构账号。"""
import hashlib
import hmac
import json
import secrets
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Collection

from domain import Problem, SCOPES, check

_ROOT = Path(__file__).resolve().parents[3]
_ITERATIONS = 600_000
_UNAVAILABLE = "本机账号库不可用"
_DENIED = "用户名或口令错误"


@contextmanager
def _connect(path, mode):
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True)) as db, db:
            db.row_factory = sqlite3.Row
            yield db
    except sqlite3.IntegrityError:
        raise Problem(409, "该用户名已存在") from None
    except sqlite3.Error:
        raise Problem(503, _UNAVAILABLE) from None


def prepare(path: Path) -> Path:
    try:
        path = path.resolve()
        if _ROOT in path.parents:
            dirs = path.relative_to(_ROOT).parts[:-1]
            check(dirs and (dirs[0] in ("local", "private") or ".secrets" in dirs),
                  400, "请将账号库放在忽略目录或仓库外")
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            path.touch(mode=0o600, exist_ok=False)
        except FileExistsError:
            check(path.is_file(), 400, "请指定独立的账号库文件")
    except (OSError, RuntimeError):
        raise Problem(503, _UNAVAILABLE) from None

    with _connect(path, "rw") as db:
        db.execute("BEGIN IMMEDIATE")
        other = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' "
                           "AND name NOT IN ('identity_accounts','sqlite_sequence')").fetchone()
        check(not other, 400, "账号库须与业务库分开")
        db.execute("""
            CREATE TABLE IF NOT EXISTS identity_accounts(
                username TEXT PRIMARY KEY NOT NULL, role TEXT NOT NULL,
                stations TEXT NOT NULL, salt BLOB NOT NULL,
                iterations INTEGER NOT NULL, password_hash BLOB NOT NULL)
        """)
    return path


def _credentials(username, password):
    check(isinstance(username, str) and 0 < len(username) <= 128
          and username == username.strip() and username.isprintable()
          and isinstance(password, str) and password.strip(), 400, "登录信息格式无效")
    try:
        encoded = password.encode("utf-8")
    except UnicodeEncodeError:
        raise Problem(400, "登录信息格式无效") from None
    check(len(encoded) <= 1024, 400, "登录信息格式无效")
    return encoded


def _scope(role, stations):
    check(isinstance(role, str) and role in SCOPES
          and isinstance(stations, (list, tuple, set, frozenset)) and stations
          and all(isinstance(s, str) and s in SCOPES[role] for s in stations),
          400, "角色或授权站点无效")
    return tuple(sorted(set(stations)))


def create_account(path: Path, username: str, password: str, role: str,
                   stations: Collection[str]) -> None:
    """只供本机交互命令和隔离测试调用，不提供注册路由。"""
    encoded = _credentials(username, password)
    sites = _scope(role, stations)
    path = prepare(path)
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", encoded, salt, _ITERATIONS)
    with _connect(path, "rw") as db:
        db.execute("INSERT INTO identity_accounts "
                   "(username,role,stations,salt,iterations,password_hash) VALUES(?,?,?,?,?,?)",
                   (username, role, json.dumps(sites), salt, _ITERATIONS, digest))


def authenticate(path, body):
    check(isinstance(body, dict) and set(body) == {"username", "password"},
          400, "登录信息格式无效")
    username = body["username"]
    encoded = _credentials(username, body["password"])
    with _connect(path, "ro") as db:
        row = db.execute("SELECT role,stations,salt,iterations,password_hash "
                         "FROM identity_accounts WHERE username=?",
                         (username,)).fetchone()

    # 未知用户也执行同等开销的口令派生，返回相同错误。
    salt = row["salt"] if row else secrets.token_bytes(16)
    if row:
        check(isinstance(salt, bytes) and len(salt) == 16
              and row["iterations"] == _ITERATIONS and isinstance(row["password_hash"], bytes),
              503, _UNAVAILABLE)
    digest = hashlib.pbkdf2_hmac("sha256", encoded, salt, _ITERATIONS)
    check(row and hmac.compare_digest(digest, row["password_hash"]), 401, _DENIED)
    try:
        stations = _scope(row["role"], json.loads(row["stations"]))
    except (Problem, TypeError, ValueError, RecursionError):
        raise Problem(401, _DENIED) from None
    return username, row["role"], stations
