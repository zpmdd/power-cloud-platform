"""独立账号库，仅用于本机虚构账号。"""
import hashlib
import hmac
import json
import secrets
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Collection

from database import Database, session
from domain import Problem, SCOPES, check, now

_ROOT = Path(__file__).resolve().parents[3]
_ITERATIONS = 600_000
_UNAVAILABLE = "本机账号库不可用"
_DENIED = "用户名或口令错误"

# 工作台按页面设置入口。保留对账起始页和组织管理，不改变服务的站点和操作授权。
MENU_PAGE_IDS = (
    "daily", "metering", "reports", "assessments", "production", "standards",
    "plans", "tasks", "inspections", "stations", "assets", "devices",
    "records", "terminals", "defects", "knowledge", "safety", "equipment",
    "tickets", "checklists", "training",
)


def menu_exclusions(pages):
    check(isinstance(pages, list) and len(pages) <= len(MENU_PAGE_IDS)
          and all(isinstance(p, str) and p in MENU_PAGE_IDS for p in pages)
          and len(set(pages)) == len(pages), 400, "请选择有效且不重复的工作台菜单")
    return [p for p in MENU_PAGE_IDS if p in pages]


def read_menu(row):
    try:
        return [] if row["hidden_pages"] is None else menu_exclusions(json.loads(row["hidden_pages"]))
    except (Problem, TypeError, ValueError, RecursionError):
        raise Problem(503, "账号菜单设置无效") from None


@contextmanager
def _connect(path, mode, *, setup=False, existing=False):
    try:
        if isinstance(path, Database):
            with session(path, "identity", write=mode == "rw", prepare=setup, existing=existing) as db:
                yield db
            return
        with closing(sqlite3.connect(path.as_uri() + "?mode=" + mode, uri=True)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            yield db
    except sqlite3.Error:
        raise Problem(503, _UNAVAILABLE) from None


def _assign_actor(db, username):
    # 编号独立随机生成。若与已有编号碰撞，只重试新编号，不覆盖任何映射。
    for _ in range(3):
        actor_id = secrets.token_hex(16)
        inserted = db.execute(
            "INSERT INTO identity_actors(username,actor_id) VALUES(?,?) "
            "ON CONFLICT(actor_id) DO NOTHING", (username, actor_id))
        if inserted.rowcount == 1:
            return actor_id
    raise Problem(503, _UNAVAILABLE)


def _file(path, existing):
    try:
        path = path.resolve()
        if _ROOT in path.parents:
            dirs = path.relative_to(_ROOT).parts[:-1]
            check(dirs and (dirs[0] in ("local", "private") or ".secrets" in dirs),
                  400, "请将账号库放在忽略目录或仓库外")
        if existing:
            check(path.is_file(), 404, "请指定已有的本机账号库")
        else:
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            try:
                path.touch(mode=0o600, exist_ok=False)
            except FileExistsError:
                check(path.is_file(), 400, "请指定独立的账号库文件")
    except (OSError, RuntimeError):
        raise Problem(503, _UNAVAILABLE) from None

    return path


def prepare(path, *, existing=False):
    if not isinstance(path, Database):
        path = _file(path, existing)
    with _connect(path, "rw", setup=True, existing=existing) as db:
        db.execute("BEGIN IMMEDIATE")
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        check(tables <= {"identity_accounts", "identity_actors", "identity_versions", "sqlite_sequence"},
              400, "账号库须与业务库分开")
        check(not existing or "identity_accounts" in tables, 400, "请指定已有的本机账号库")
        if "identity_versions" in tables:
            check({"identity_accounts", "identity_actors"} <= tables, 503, _UNAVAILABLE)
            if "hidden_pages" not in {r["name"] for r in db.execute("PRAGMA table_info(identity_versions)")}:
                db.execute("ALTER TABLE identity_versions ADD COLUMN hidden_pages TEXT")
            return path
        db.execute("""
            CREATE TABLE IF NOT EXISTS identity_accounts(
                username TEXT PRIMARY KEY NOT NULL, role TEXT NOT NULL,
                stations TEXT NOT NULL, salt BLOB NOT NULL,
                iterations INTEGER NOT NULL, password_hash BLOB NOT NULL)
        """)
        db.execute("""
            CREATE TABLE IF NOT EXISTS identity_actors(
                username TEXT PRIMARY KEY NOT NULL
                    REFERENCES identity_accounts(username) ON DELETE CASCADE,
                actor_id TEXT NOT NULL UNIQUE
                    CHECK(length(actor_id)=32 AND actor_id NOT GLOB '*[^0-9a-f]*'))
        """)
        # 旧账号库在同一写事务中补齐映射，重复启动保留已经分配的编号。
        missing = db.execute("""
            SELECT username FROM identity_accounts LEFT JOIN identity_actors USING(username)
            WHERE actor_id IS NULL
        """).fetchall()
        for row in missing:
            _assign_actor(db, row["username"])
        # 初次升级只复制岗位与站点。原表没有建号时间，不补造历史时间。
        db.execute("""
            CREATE TABLE identity_versions(
                actor_id TEXT NOT NULL REFERENCES identity_actors(actor_id),
                version INTEGER NOT NULL CHECK(version > 0),
                enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
                role TEXT NOT NULL, stations TEXT NOT NULL, changed_at TEXT, hidden_pages TEXT,
                PRIMARY KEY(actor_id,version)) WITHOUT ROWID
        """)
        db.execute("""
            INSERT INTO identity_versions(actor_id,version,enabled,role,stations,changed_at)
            SELECT actor_id,1,1,role,stations,NULL
            FROM identity_accounts JOIN identity_actors USING(username)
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


def append_version(db, actor_id, version, enabled, role, stations, hidden_pages=()):
    db.execute("""
        INSERT INTO identity_versions(actor_id,version,enabled,role,stations,changed_at,hidden_pages)
        VALUES(?,?,?,?,?,?,?)
    """, (actor_id, version, enabled, role, json.dumps(stations), now(),
          json.dumps(hidden_pages) if hidden_pages else None))


def active_version(path, actor_id, version):
    with _connect(path, "ro") as db:
        row = db.execute("""
            SELECT version,enabled FROM identity_versions
            WHERE actor_id=? ORDER BY version DESC LIMIT 1
        """, (actor_id,)).fetchone()
    return row is not None and row["enabled"] == 1 and row["version"] == version


def create_account(path: Path, username: str, password: str, role: str,
                   stations: Collection[str]) -> None:
    """只供本机交互命令和隔离测试调用，不提供注册路由。"""
    encoded = _credentials(username, password)
    sites = _scope(role, stations)
    path = prepare(path)
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", encoded, salt, _ITERATIONS)
    with _connect(path, "rw") as db:
        inserted = db.execute("""
            INSERT INTO identity_accounts(username,role,stations,salt,iterations,password_hash)
            VALUES(?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING
        """, (username, role, json.dumps(sites), salt, _ITERATIONS, digest))
        check(inserted.rowcount == 1, 409, "该用户名已存在")
        actor_id = _assign_actor(db, username)
        append_version(db, actor_id, 1, True, role, sites)


def authenticate(path, body):
    check(isinstance(body, dict) and set(body) == {"username", "password"},
          400, "登录信息格式无效")
    username = body["username"]
    encoded = _credentials(username, body["password"])
    with _connect(path, "ro") as db:
        row = db.execute("""
            SELECT v.role,v.stations,v.enabled,v.version,actor_id,v.hidden_pages,salt,iterations,password_hash
            FROM identity_accounts JOIN identity_actors USING(username)
            JOIN identity_versions v USING(actor_id)
            WHERE username=? ORDER BY v.version DESC LIMIT 1
        """, (username,)).fetchone()

    # 未知用户也执行同等开销的口令派生，返回相同错误。
    salt = row["salt"] if row else secrets.token_bytes(16)
    if row:
        check(isinstance(salt, bytes) and len(salt) == 16
              and row["iterations"] == _ITERATIONS and isinstance(row["password_hash"], bytes),
              503, _UNAVAILABLE)
    digest = hashlib.pbkdf2_hmac("sha256", encoded, salt, _ITERATIONS)
    check(row and hmac.compare_digest(digest, row["password_hash"]) and row["enabled"]
          and active_version(path, row["actor_id"], row["version"]), 401, _DENIED)
    try:
        stations = _scope(row["role"], json.loads(row["stations"]))
    except (Problem, TypeError, ValueError, RecursionError):
        raise Problem(401, _DENIED) from None
    return username, row["role"], stations, row["actor_id"], row["version"], read_menu(row)
