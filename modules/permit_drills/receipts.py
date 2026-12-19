"""按已校验的本站虚构演练历史生成只读对照和逐步回执。"""
import csv
import io
import unicodedata
from hashlib import sha256

from domain import check, check_snapshot, report_snapshot


_MAX_RECORDS = 200
_MAX_STEPS = 1000
_MAX_BYTES = 2 * 1024 * 1024
_TOO_LARGE = "演练回执超出单次查询或下载上限，请缩小查询范围"
_TYPES = {"work": "工作票", "operation": "操作票"}
_ROLES = {"operator": "运行员", "reviewer": "审核员"}
_STATES = {
    "pending": "待审", "returned": "已退回", "approved": "已审核", "issued": "已模拟签发",
    "permitted": "已模拟许可", "executed": "已模拟执行", "finished": "已终结", "archived": "已演练归档",
}
_ACTIONS = {
    "fill": "填票送审", "return": "审核退回", "resubmit": "更正重送", "approve": "审核通过",
    "issue": "模拟签发", "permit": "模拟许可", "execute": "模拟执行", "finish": "终结", "archive": "演练归档",
}
_FIELDS = ("version", "action", "status", "role", "at", "deviceId", "title", "note")
_COLUMNS = ("版本", "岗位", "时间", "设备编号", "主题", "说明")


def _item(row):
    history = [{k: step[k] for k in _FIELDS} for step in row["history"]]
    # 原流程已核实退回紧随填票或重送，且退回之后只能重送，不能用本票的最终值回填。
    corrections = [
        dict(before=history[i - 1], returned=step, after=history[i + 1] if i + 1 < len(history) else None)
        for i, step in enumerate(history) if step["action"] == "return"
    ]
    latest = history[-1]
    return dict(row, history=history, corrections=corrections, deviceId=latest["deviceId"],
                title=latest["title"], createdAt=history[0]["at"], updatedAt=latest["at"])


def _cell(text):
    if unicodedata.normalize("NFKC", text).lstrip("\ufeff \r\n\t").startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


def _values(step):
    if step is None:
        return ("",) * len(_COLUMNS)
    return (step["version"], _ROLES[step["role"]], step["at"], step["deviceId"],
            _cell(step["title"]), _cell(step["note"]))


def _csv(sid, items, notice):
    output = io.StringIO(newline="")
    output.write("\ufeff")
    writer = csv.writer(output)
    writer.writerow((f"电站编号（{notice}）", "演练声明", "记录号", "票种", "当前状态", "当前版本",
                     "演练动作", "步骤状态", *_COLUMNS, "更正情况",
                     *("更正前" + name for name in _COLUMNS), *("更正后" + name for name in _COLUMNS)))
    for item in items:
        base = (sid, notice, item["id"], _TYPES[item["type"]], _STATES[item["status"]], item["version"])
        corrections = iter(item["corrections"])
        for step in item["history"]:
            action = step["action"]
            comparison = ("",) * (1 + 2 * len(_COLUMNS))
            if action == "return":
                pair = next(corrections)
                comparison = ("已重送" if pair["after"] else "待重送",
                              *_values(pair["before"]), *_values(pair["after"]))
            writer.writerow((*base, _ACTIONS[action], _STATES[step["status"]], *_values(step), *comparison))
    data = output.getvalue()
    check(len(data.encode("utf-8")) <= _MAX_BYTES, 413, _TOO_LARGE)
    return f"电力云平台-两票虚构演练回执-{sid}.csv", "text/csv", data


def report(sid, rows, filters, snapshot, notice):
    matched = []
    count = 0
    for row in rows:
        current = dict(row, deviceId=row["history"][-1]["deviceId"])
        if any(current[key] != value for key, value in filters.items()):
            continue
        count += len(row["history"])
        check(len(matched) < _MAX_RECORDS and count <= _MAX_STEPS, 413, _TOO_LARGE)
        matched.append(row)
    actual = report_snapshot(dict(stationId=sid, filters=filters, permitDrills=matched))
    if snapshot is not None:
        check_snapshot([snapshot], actual)
    items = [_item(row) for row in matched]
    # 返回快照前也核对转义后的实际下载体积，避免给出无法下载的结果。
    download = _csv(sid, items, notice)
    if snapshot is not None:
        return download
    return dict(stationId=sid, notice=notice, filters=filters, recordCount=len(items),
                stepCount=count, snapshot=actual, items=items,
                csvSha256=sha256(download[2].encode("utf-8")).hexdigest())
