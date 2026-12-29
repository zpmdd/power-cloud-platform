"""本站虚构目录按原号留档。只追加事件，原部门树和角色定义始终保留。"""
import json
from collections import Counter

from domain import Problem, check, note

from . import departments
from .preview import lineage


GROUPS = ("departments", "roles")


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS organization_catalog_events(
            station TEXT NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL,
            subject TEXT NOT NULL, at TEXT NOT NULL, detail TEXT NOT NULL,
            PRIMARY KEY(station, version)
        )
    """)


def _event(row, version):
    group, key, number, at, raw = row
    try:
        event = json.loads(raw)
        check(group in GROUPS and 1 < number <= version
              and event["group"] == group and event["id"] == key == event["item"]["id"]
              and event["version"] == number and event["at"] == at
              and event["action"] in ("archive", "restore") and event["reason"].strip()
              and isinstance(event["parentPath"], list), 409, "目录留档状态待核对")
    except (KeyError, TypeError, ValueError, AttributeError):
        raise Problem(409, "目录留档状态待核对") from None
    return event


def _latest(db, sid, version):
    rows = db.execute("""
        SELECT kind,subject,version,at,detail FROM organization_catalog_events
        WHERE station=? AND version IN (
            SELECT MAX(version) FROM organization_catalog_events WHERE station=? GROUP BY kind,subject
        )
    """, (sid, sid))
    return {(row[0], row[1]): _event(row, version) for row in rows}


def archived(db, sid, version):
    return {key for key, event in _latest(db, sid, version).items() if event["action"] == "archive"}


def require_current(archived_keys, group, ids):
    check(not any((group, key) in archived_keys for key in ids if isinstance(key, str)),
          409, "目录项已留档，不能修改或新引用，请刷新核对")


def statuses(data, latest, drafted):
    """两种方向都按当前全量关系判断。独立草案只取有记录的部门号。"""
    result = dict(supported=True, departments=[], roles=[])
    parents = {item["id"]: item for item in data["departments"]}
    references = departments.references(data)
    assigned = {key for user in data["users"] for key in user["roleIds"]}
    for group in GROUPS:
        items = data[group]
        codes = Counter(item["code"].upper() for item in items)
        names = Counter(_name(group, item) for item in items)
        for item in items:
            key = item["id"]
            event = latest.get((group, key))
            removed = event is not None and event["action"] == "archive"
            reasons = []
            if removed and event["item"] != item:
                reasons.append("当前原件与留档时不一致，请核对")
            if codes[item["code"].upper()] > 1 or names[_name(group, item)] > 1:
                reasons.append("名称或编码与其他目录项冲突")
            if group == "departments":
                parent = item["parentId"]
                if parent is None:
                    reasons.append("根部门只读")
                elif parent not in parents:
                    reasons.append("原上级部门缺失")
                elif latest.get((group, parent), {}).get("action") == "archive":
                    reasons.append("原上级部门已留档")
                elif not parents[parent]["enabled"]:
                    reasons.append("原上级部门已停用")
                if item["enabled"] is not False:
                    reasons.append("部门尚未停用")
                reasons.extend(references[key])
                if key in drafted:
                    reasons.append("已有部门电站草案（含已存为空）")
            else:
                if item.get("catalogOnly") is not True:
                    reasons.append("内置或未确认自建来源的角色只读")
                if item["assignable"] is not False:
                    reasons.append("角色仍可新分配")
                if item["permissions"] != []:
                    reasons.append("角色仍有业务动作")
                if item["scope"] != "CUSTOM" or item["departmentIds"] != []:
                    reasons.append("角色范围未清空")
                if key in assigned:
                    reasons.append("仍有人员档案分配（含停用档案）")
                if key in data["baseline"]["roleIds"]:
                    reasons.append("样例基准仍在引用")
                if data["draft"] and key in data["draft"]["roleIds"]:
                    reasons.append("已存草案仍在引用")
            result[group].append(dict(id=key, archived=removed, lastVersion=event["version"] if event else None,
                                      blockedBy=reasons))
    return result


def _name(group, item):
    if group == "departments":
        return item["parentId"], item["name"].strip()
    return item["name"].casefold()


def snapshot(db, data):
    sid = data["stationId"]
    latest = _latest(db, sid, data["version"])
    drafted = {row[0] for row in db.execute(
        "SELECT DISTINCT department_id FROM organization_station_drafts WHERE station=?", (sid,))}
    return statuses(data, latest, drafted)


def history(db, data, group, key):
    rows = db.execute("""
        SELECT kind,subject,version,at,detail FROM organization_catalog_events
        WHERE station=? AND kind=? AND subject=? ORDER BY version DESC
    """, (data["stationId"], group, key))
    return dict(stationId=data["stationId"], fictional=True, applied=False, version=data["version"],
                group=group, id=key, events=[_event(row, data["version"]) for row in rows])


def prepare(db, data, group, item, body, at):
    check(body.keys() == {"version", "action", "reason"} and body["action"] in ("archive", "restore"),
          400, "请提供版本、留档或还原动作及原因")
    reason = note(body, "reason")
    check(len(reason) <= 200, 400, "原因不能超过 200 字")
    status = next(row for row in snapshot(db, data)[group] if row["id"] == item["id"])
    check(status["archived"] == (body["action"] == "restore"), 409, "目录留档状态已变更，请刷新核对")
    if status["blockedBy"]:
        raise Problem(409, "、".join(status["blockedBy"]))
    path = []
    if group == "departments":
        names = {d["id"]: d["name"] for d in data[group]}
        parents = lineage(data[group], include_disabled=True)[item["id"]][:-1]
        path = [dict(id=key, name=names[key]) for key in parents]
    return dict(group=group, id=item["id"], version=data["version"] + 1, action=body["action"],
                at=at, reason=reason, item=item, parentPath=path)


def append(db, sid, event):
    inserted = db.execute("""
        INSERT INTO organization_catalog_events(station,version,kind,subject,at,detail)
        VALUES(?,?,?,?,?,?) ON CONFLICT(station,version) DO NOTHING
    """, (sid, event["version"], event["group"], event["id"], event["at"], json.dumps(event, ensure_ascii=False)))
    check(inserted.rowcount == 1, 409, "目录版本已变更，请刷新核对")
