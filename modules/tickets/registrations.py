"""本站虚构卷内资料按登记号留版，来源票仅供查阅。"""
import json
import re
from uuid import uuid4

from domain import check, now
from modules.sites import _text


_FIXED = {"type", "sourceTicketId", "project"}
_EDITABLE = {"title", "fileRef", "note"}
_CONFLICT = "登记版本或请求内容已变更，请重新打开核对"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS tickets_registration_versions(
            stationId TEXT NOT NULL, registrationId TEXT NOT NULL, version INTEGER NOT NULL,
            requestId TEXT NOT NULL, at TEXT NOT NULL, role TEXT NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(stationId, registrationId, version), UNIQUE(stationId, requestId))
    """)


def _entry(sid, key, registered_at, version, at, role, data):
    return dict(data, source="local", stationId=sid, registrationId=key, registeredAt=registered_at,
                version=version, at=at, role=role)


def _latest(db, sid):
    rows = db.execute("""
        SELECT r.registrationId, firstEntry.at, r.version, r.at, r.role, r.data
        FROM tickets_registration_versions r
        JOIN tickets_registration_versions firstEntry ON firstEntry.stationId=r.stationId
            AND firstEntry.registrationId=r.registrationId AND firstEntry.version=1
        WHERE r.stationId=? AND r.version=(
            SELECT MAX(v.version) FROM tickets_registration_versions v
            WHERE v.stationId=r.stationId AND v.registrationId=r.registrationId)
        ORDER BY firstEntry.at DESC, r.registrationId
    """, (sid,))
    return [_entry(sid, key, registered_at, version, at, role, json.loads(raw))
            for key, registered_at, version, at, role, raw in rows]


def _history(sid, key, rows):
    check(rows, 404, "本站没有该资料登记")
    registered_at = rows[-1][1]
    versions = [_entry(sid, key, registered_at, version, at, role, json.loads(raw))
                for version, at, role, raw in rows]
    for number, item in enumerate(reversed(versions), 1):
        check(item["version"] == number and all(item[k] == versions[-1][k] for k in _FIXED),
              409, "资料登记历版不一致，请核对")
    return dict(current=versions[0], versions=versions)


def _detail(db, sid, key):
    rows = db.execute("""
        SELECT version, at, role, data FROM tickets_registration_versions
        WHERE stationId=? AND registrationId=? ORDER BY version DESC
    """, (sid, key)).fetchall()
    return _history(sid, key, rows)


def _fields(body, creating):
    from . import TYPES

    expected = _EDITABLE | {"requestId"} | (_FIXED if creating else {"version", "reason"})
    check(body.keys() == expected, 400, "请按本地资料登记表提交完整字段")
    check(isinstance(body["requestId"], str) and re.fullmatch("[0-9a-f]{32}", body["requestId"]),
          400, "资料登记请求标识无效")
    title = _text(body["title"], "资料题名", 120)
    ref = _text(body["fileRef"], "卷内索引", 80)
    check("/" not in ref and "\\" not in ref and not ref.lower().startswith("file:"),
          400, "请填写卷内索引文字，不要填写文件路径")
    note = body["note"]
    check(note is None or isinstance(note, str), 400, "本地说明须为文本或留空")
    note = _text(note, "本地说明", 500, multiline=True) if note and note.strip() else ""
    fields = dict(title=title, fileRef=ref, note=note, reason=None)
    if creating:
        check(isinstance(body["type"], str) and body["type"] in TYPES, 400, "请选择工作票或操作票")
        for name in ("sourceTicketId", "project"):
            value = body[name]
            check(value is None or (isinstance(value, str) and value.strip()), 400, "请选择来源档案和项目部或留空")
        fields.update({k: body[k] for k in _FIXED})
    else:
        check(type(body["version"]) is int and body["version"] > 0, 400, "请提供当前登记版本")
        fields["reason"] = _text(body["reason"], "修订原因", 500, multiline=True)
    return fields


def _source_project(fields, ticket):
    check(ticket["id"] == fields["sourceTicketId"] and ticket["type"] == fields["type"],
          400, "来源档案编号或票种不符")
    check(fields["project"] is None or fields["project"] == ticket["project"], 400, "项目部须与来源档案一致")
    return ticket["project"]


def _revision(current, version, fields):
    check(version == current["version"], 409, _CONFLICT)
    check(any(fields[k] != current[k] for k in _EDITABLE), 400, "本地登记资料未修改")
    return dict(fields, **{k: current[k] for k in _FIXED})


def _receipt(detail, request_id, expected):
    # 履历倒序，同一请求在后续修订后仍须核对它实际保存的整版资料。
    number = expected["version"]
    versions = detail["versions"]
    check(number <= len(versions) and versions[-number] == expected, 409, _CONFLICT)
    return dict(detail, requestId=request_id, savedVersion=number)


def _save(db, sid, key, role, body):
    from . import _archive_ticket, _options

    fields = _fields(body, key is None)
    request_id = body["requestId"]
    number = body.get("version", 0) + 1
    if not db.in_transaction:
        db.begin_write()
    prior = db.execute("""
        SELECT registrationId, version, at FROM tickets_registration_versions
        WHERE stationId=? AND requestId=?
    """, (sid, request_id)).fetchone()
    if prior:
        check((key is None or key == prior[0]) and number == prior[1], 409, _CONFLICT)
        detail = _detail(db, sid, prior[0])
        # 首次提交由来源带入的项目按留存值核对，不用当前来源重建旧版。
        if key is None and fields["sourceTicketId"] and fields["project"] is None:
            fields["project"] = detail["current"]["project"]
        expected = dict(detail["current"], **fields, version=number, at=prior[2], role=role)
        return _receipt(detail, request_id, expected)

    at = now()
    if key is None:
        if fields["sourceTicketId"] is not None:
            ticket = _archive_ticket(db, sid, fields["sourceTicketId"])
            fields["project"] = _source_project(fields, ticket)
        elif fields["project"] is not None:
            check(fields["project"] in _options(db, sid, "project"), 400, "请选择本站已有项目部")
        key, registered_at = "R-" + uuid4().hex, at
    else:
        current = _detail(db, sid, key)["current"]
        fields = _revision(current, body["version"], fields)
        registered_at = current["registeredAt"]
    expected = _entry(sid, key, registered_at, number, at, role, fields)
    change = db.execute("""
        INSERT INTO tickets_registration_versions(stationId,registrationId,version,requestId,at,role,data)
        VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
    """, (sid, key, number, request_id, at, role, json.dumps(fields, ensure_ascii=False)))
    check(change.rowcount == 1, 409, _CONFLICT)
    return _receipt(_detail(db, sid, key), request_id, expected)


def handle(db, method, sid, tail, query, role, body):
    check(not query, 400, "本地资料登记不接受查询参数")
    check(not tail or (len(tail) == 1 and re.fullmatch("R-[0-9a-f]{32}", tail[0])), 404, "登记路径不存在")
    key = tail[0] if tail else None
    if method == "GET":
        return _detail(db, sid, key) if key else dict(stationId=sid, items=_latest(db, sid))
    check(method == ("PUT" if key else "POST"), 405, "不支持该登记操作")
    check(role == "operator", 403, "仅运行员可维护本地登记资料")
    return _save(db, sid, key, role, body)
