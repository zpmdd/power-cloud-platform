"""站内生产方案的维护与版本快照。原方案表保留当前值。"""
import json
import re
from uuid import uuid4

from domain import check, now


_FIELDS = {"name", "title", "category", "cycle", "months", "items"}


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS production_plan_revisions(
            stationId TEXT NOT NULL, planId TEXT NOT NULL, version INTEGER NOT NULL,
            role TEXT, at TEXT, reason TEXT NOT NULL, snapshot TEXT NOT NULL,
            PRIMARY KEY(stationId,planId,version),
            FOREIGN KEY(stationId,planId) REFERENCES production_plans(stationId,id))""")
    # 老库和预置方案没有创建人、时间。只补首版，不推测历史。
    rows = db.execute("""
        SELECT p.* FROM production_plans p WHERE NOT EXISTS (
            SELECT 1 FROM production_plan_revisions r
            WHERE r.stationId=p.stationId AND r.planId=p.id)""")
    columns = [column[0] for column in rows.description]
    for row in rows.fetchall():
        plan = dict(zip(columns, row))
        plan.update(version=1, months=json.loads(plan["months"]), items=json.loads(plan["items"]))
        _record(db, plan, None, "初始方案")


def _record(db, plan, role, reason):
    db.execute("""
        INSERT INTO production_plan_revisions
            (stationId,planId,version,role,at,reason,snapshot) VALUES(?,?,?,?,?,?,?)""",
        (plan["stationId"], plan["id"], plan["version"], role, now() if role else None,
         reason, json.dumps(plan, ensure_ascii=False)))


def history(db, sid, plan_id):
    rows = db.execute("""
        SELECT version,role,at,reason,snapshot FROM production_plan_revisions
        WHERE stationId=? AND planId=? ORDER BY version""", (sid, plan_id))
    events = [dict(version=v, role=role, at=at, reason=reason, plan=json.loads(data))
              for v, role, at, reason, data in rows]
    check(events, 404, "生产方案不存在")
    return events


def version(db, sid, plan_id):
    current = db.execute("""
        SELECT MAX(version) FROM production_plan_revisions
        WHERE stationId=? AND planId=?""", (sid, plan_id)).fetchone()[0]
    check(current, 404, "生产方案不存在")
    return current


def text(value, label):
    check(isinstance(value, str) and value.strip() and len(value) <= 1000,
          400, f"{label}不能为空且最多 1000 字")
    return value.strip()


def _items(items):
    check(isinstance(items, list) and items, 400, "请至少设置一个执行项")
    seen, result = set(), []
    for index, item in enumerate(items, 1):
        label = f"第 {index} 个执行项"
        check(isinstance(item, dict), 400, label + "格式无效")
        key, kind = item.get("id"), item.get("type")
        check(isinstance(key, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", key),
              400, label + "编号无效")
        check(key not in seen, 400, label + "编号重复")
        seen.add(key)
        field = dict(id=key, label=text(item.get("label"), label + "名称"), type=kind)
        if kind == "integer":
            lo, hi = item.get("min"), item.get("max")
            check(type(lo) is int and type(hi) is int and 0 <= lo <= hi <= 2**53 - 1,
                  400, label + "整数范围无效")
            field.update(min=lo, max=hi)
        elif kind == "choice":
            options = item.get("options")
            check(isinstance(options, list) and options, 400, label + "需要备选值")
            options = [text(option, label + "选项") for option in options]
            check(len(set(options)) == len(options), 400, label + "选项重复")
            field["options"] = options
        else:
            check(kind == "text", 400, label + "填报类型无效")
        check(item.keys() == field.keys(), 400, label + "字段与填报类型不匹配")
        result.append(field)
    return result


def save(db, sid, role, body, plan_id=None):
    check(role == "operator", 403, "无生产方案维护权限")
    editing = plan_id is not None
    expected = _FIELDS | {"version", "reason"} if editing else _FIELDS
    check(body.keys() == expected, 400, "请检查生产方案字段是否齐全")
    if editing:
        current = version(db, sid, plan_id)
        check(type(body["version"]) is int, 400, "方案版本须为整数")
        check(body["version"] == current, 409, "方案已变更，请刷新")
        reason = text(body["reason"], "修改原因")
    else:
        current, plan_id, reason = 0, "prod-plan-" + uuid4().hex, "新增方案"
    months = body["months"]
    check(isinstance(months, list) and months and
          all(type(m) is int and 1 <= m <= 12 for m in months)
          and len(months) == len(set(months)), 400, "请填写不重复的 1 至 12 月执行月份")
    plan = dict(stationId=sid, id=plan_id, version=current + 1, name=text(body["name"], "方案名称"),
                title=text(body["title"], "任务标题"), category=text(body["category"], "任务类别"),
                cycle=text(body["cycle"], "执行周期"), months=sorted(months), items=_items(body["items"]))
    other = db.execute("SELECT 1 FROM production_plans WHERE stationId=? AND name=? AND id<>?",
                       (sid, plan["name"], plan_id)).fetchone()
    check(not other, 409, "本站已有同名生产方案")
    params = dict(plan, months=json.dumps(plan["months"]), items=json.dumps(plan["items"]))
    if editing:
        db.execute("""
            UPDATE production_plans SET name=:name,title=:title,category=:category,cycle=:cycle,
                months=:months,items=:items WHERE stationId=:stationId AND id=:id""", params)
    else:
        db.execute("""
            INSERT INTO production_plans(stationId,id,name,title,category,cycle,months,items)
            VALUES(:stationId,:id,:name,:title,:category,:cycle,:months,:items)""", params)
    _record(db, plan, role, reason)
    return plan
