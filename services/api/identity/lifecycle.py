"""本机虚构账号的岗位、站点与启停记录。仅供本机 Python 调用。"""
import json
import re
from pathlib import Path

from domain import Problem, check
from ._accounts import _connect, _scope, append_version, menu_exclusions, prepare, read_menu

_UNSET = object()
_FIELDS = "actor_id,version,enabled,role,stations,changed_at,hidden_pages"


def _actor(actor_id):
    check(isinstance(actor_id, str) and re.fullmatch(r"[0-9a-f]{32}", actor_id),
          400, "操作人编号无效")


def _public(row):
    check(row is not None, 404, "未找到本机账号")
    try:
        stations = _scope(row["role"], json.loads(row["stations"]))
    except (Problem, TypeError, ValueError, RecursionError):
        raise Problem(503, "账号的岗位或站点配置无效") from None
    record = dict(actorId=row["actor_id"], enabled=bool(row["enabled"]), role=row["role"],
                  stations=list(stations), version=row["version"])
    if pages := read_menu(row):
        record["hiddenPages"] = pages
    return record


def _current(db, actor_id):
    return _public(db.execute(f"""
        SELECT {_FIELDS} FROM identity_versions
        WHERE actor_id=? ORDER BY version DESC LIMIT 1
    """, (actor_id,)).fetchone())


class AccountDirectory:
    """仅管理已有虚构账号。所有写入都要求稳定编号和当前版本。"""

    def __init__(self, path: Path):
        self._path = prepare(path, existing=True)

    def list(self):
        with _connect(self._path, "ro") as db:
            return [_public(row) for row in db.execute(f"""
                SELECT {_FIELDS} FROM identity_versions JOIN (
                    SELECT actor_id,MAX(version) AS version FROM identity_versions GROUP BY actor_id
                ) latest USING(actor_id,version) ORDER BY actor_id
            """)]

    def get(self, actor_id):
        _actor(actor_id)
        with _connect(self._path, "ro") as db:
            return _current(db, actor_id)

    def history(self, actor_id):
        """按版本倒序，旧库初始记录的变更时间未知。"""
        _actor(actor_id)
        with _connect(self._path, "ro") as db:
            rows = db.execute(f"""
                SELECT {_FIELDS} FROM identity_versions WHERE actor_id=? ORDER BY version DESC
            """, (actor_id,))
            result = [dict(_public(row), changedAt=row["changed_at"]) for row in rows]
        check(result, 404, "未找到本机账号")
        return result

    def update(self, actor_id, version, *, enabled=_UNSET, role=_UNSET, stations=_UNSET, hidden_pages=_UNSET):
        """启停可单独修改。变更授权时必须同时指定岗位与完整站点集合。"""
        _actor(actor_id)
        check(type(version) is int and version > 0, 400, "请提供有效的账号版本")
        check(enabled is _UNSET or isinstance(enabled, bool), 400, "启停状态无效")
        check((role is _UNSET) == (stations is _UNSET), 400, "请同时指定岗位与授权站点")
        if role is not _UNSET:
            stations = list(_scope(role, stations))
        if hidden_pages is not _UNSET:
            hidden_pages = menu_exclusions(hidden_pages)
        with _connect(self._path, "rw") as db:
            db.execute("BEGIN IMMEDIATE")
            old = _current(db, actor_id)
            check(version == old["version"], 409, "账号已变更，请重新读取后再操作")
            if enabled is _UNSET:
                enabled = old["enabled"]
            if role is _UNSET:
                role, stations = old["role"], old["stations"]
            previous = old.get("hiddenPages", [])
            if hidden_pages is _UNSET:
                hidden_pages = previous
            check((enabled, role, stations, hidden_pages) != (old["enabled"], old["role"], old["stations"], previous),
                  400, "账号设置未变化")
            append_version(db, actor_id, version + 1, enabled, role, stations, hidden_pages)
            return _current(db, actor_id)
