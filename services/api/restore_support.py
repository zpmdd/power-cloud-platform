"""只读打开已停止写入的单文件业务库副本。"""
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from server import ACCOUNT_DATA_ID


class Mismatch(Exception):
    """仅返回检查项目，不在终端输出业务内容。"""


def require(ok, message):
    if not ok:
        raise Mismatch(message)


def independent(reference, restored):
    left, right = reference.resolve(strict=True), restored.resolve(strict=True)
    require(not left.samefile(right), "请分别提供基准备份与独立恢复件")
    return left, right


def snapshot_state(path):
    require(path.is_file(), "请指定已存在的业务库备份副本")
    require(not any(Path(str(path) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")),
            "发现数据库伴随文件，请停止写入，用 SQLite 备份功能另存独立副本")
    info = path.stat()
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


@contextmanager
def snapshot(path):
    before = snapshot_state(path)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.row_factory = sqlite3.Row
        kind = db.execute("PRAGMA application_id").fetchone()[0]
        names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        require(kind in (0, ACCOUNT_DATA_ID) and "identity_accounts" not in names
                and {"training_records", "activity_records"} <= names, "需要配套的业务库，不能使用账号库")
        require([r[0] for r in db.execute("PRAGMA integrity_check")] == ["ok"], "数据库完整性检查未通过")
        yield db, kind, names
    require(snapshot_state(path) == before, "核对期间副本发生变化，请重新提供独立副本")
