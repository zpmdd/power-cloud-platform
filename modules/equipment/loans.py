"""虚构领还演练。动作随台账版本追加，日期及借用状态均由服务端判定。"""
import json
from uuid import uuid4

from domain import check, verify_version


def _movements(tool):
    history = tool["history"]
    check(len(history) == tool["version"], 409, "台账历史不完整，请核对记录")
    active = None
    moves = []
    for version, row in enumerate(history, 1):
        check(row["version"] == version, 409, "台账版本不连续，请核对记录")
        if "movement" not in row:
            continue
        move = row["movement"]
        check(isinstance(move, dict) and move.get("loanId") and move.get("borrower"),
              409, "领还记录不完整，请核对记录")
        if move.get("action") == "borrow":
            check(active is None, 409, "领用记录重复，请核对记录")
            active = move
        else:
            check(move.get("action") == "return" and active and move["loanId"] == active["loanId"]
                  and move["borrower"] == active["borrower"], 409, "归还与领用记录不符，请核对记录")
            active = None
        moves.append(row)
    return moves


def loan_state(tool, due, today):
    moves = _movements(tool)
    if moves and moves[-1]["movement"]["action"] == "borrow":
        last = moves[-1]
        move = last["movement"]
        return dict(asOf=today.isoformat(), state="borrowed", loanId=move["loanId"],
                    borrower=move["borrower"], borrowedAt=last["at"], reason="已领用，请先归还")
    reason = {"testing": "送检中，不能领用", "retired": "已报废，不能领用"}.get(tool["status"])
    if tool["status"] != "stored":
        reason = reason or "台账状态不明确，不能领用"
    elif not tool.get("lastCheckDate") or due["dueStatus"] == "missing":
        reason = "未登记校验日期，不能领用"
    elif tool["lastCheckDate"] > today.isoformat():
        reason = "校验日期晚于今天，不能领用"
    elif due["dueStatus"] == "today":
        reason = "今日到期，不能领用"
    elif due["dueStatus"] == "overdue":
        reason = "校验已逾期，不能领用"
    return dict(asOf=today.isoformat(), state="blocked" if reason else "ready", reason=reason or "")


def record_loan(tool, body, at, state):
    from . import _text

    action = body.get("action")
    check(action in ("borrow", "return"), 400, "请指定领用或归还")
    field = "borrower" if action == "borrow" else "loanId"
    check(body.keys() <= {"action", "version", "note", field}, 400, "领还字段无效")
    verify_version(body, tool["version"])
    note = _text(body, "note", "领还备注", 300, False)
    if action == "borrow":
        check(state["state"] == "ready", 409, state["reason"])
        borrower = _text(body, "borrower", "虚构领用人", 40)
        loan_id = uuid4().hex
    else:
        check(state["state"] == "borrowed", 409, "没有待归还的领用记录")
        loan_id = _text(body, "loanId", "领用记录号", 32)
        check(loan_id == state["loanId"], 409, "领用记录已变更，请刷新后核对")
        borrower = state["borrower"]
    movement = dict(action=action, loanId=loan_id, borrower=borrower, note=note)
    # 与普通维护共用同一个版本序列，沿用保存时的原子版本检查和操作记录。
    tool["version"] += 1
    fields = {k: v for k, v in tool.items() if k not in ("id", "stationId", "history")}
    tool["history"].append(dict(fields, at=at, role="operator", movement=movement))


def records(db, sid, query):
    from . import _text

    filters = {}
    for key, values in query.items():
        check(key in ("action", "toolId", "q") and isinstance(values, list) and len(values) == 1,
              400, "领还筛选条件无效")
        filters[key] = _text({key: values[0]}, key, "领还筛选条件", 100)
    action = filters.get("action")
    check(action in (None, "borrow", "return"), 400, "领还动作无效")
    keyword = filters.get("q", "").casefold()
    sql = "SELECT id,data FROM equipment_records WHERE station=? AND kind='tools'"
    args = [sid]
    if "toolId" in filters:
        sql += " AND id=?"
        args.append(filters["toolId"])
    items = []
    for ident, data in db.execute(sql, args):
        tool = json.loads(data)
        check(tool["stationId"] == sid and tool["id"] == ident, 409, "台账归属不符，请核对记录")
        for row in _movements(tool):
            move = row["movement"]
            if action and move["action"] != action:
                continue
            if keyword and not any(keyword in value.casefold() for value in (
                    row["code"], row["name"], row["project"], move["borrower"], move["loanId"])):
                continue
            items.append(dict(stationId=sid, toolId=ident, at=row["at"], version=row["version"],
                              project=row["project"], name=row["name"], code=row["code"],
                              status=row["status"], nextCheckDate=row["nextCheckDate"], **move))
    items.sort(key=lambda row: (row["at"], row["version"], row["toolId"]), reverse=True)
    return dict(stationId=sid, items=items)
