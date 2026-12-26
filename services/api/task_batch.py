"""巡检任务批审与按计划起止日期派单。写事务及逐单操作记录由服务入口统一处理。"""
import csv
import hashlib
import io
import json
import re
import sqlite3
from collections import defaultdict

import domain
from domain import Problem, SCOPES, check
from inspection import assignment, valid_day
from modules import evidence, standards


_HEADER = ["电站编号", "巡检方案编号", "方案版本", "计划开始日期", "计划结束日期"]
_LIMIT = 20


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS task_imports(
            station TEXT NOT NULL, request_id TEXT NOT NULL,
            digest TEXT NOT NULL, result TEXT NOT NULL,
            PRIMARY KEY(station, request_id))""")


def _change(db, sid, role, label, tid, body, snapshot=None, *, forms=None):
    try:
        return domain.change_task(db, sid, tid, role, body, snapshot=snapshot, forms=forms,
                                  check_photos=evidence.require_available)
    except Problem as exc:
        raise Problem(exc.status, f"{label}，{exc}") from None
    except sqlite3.Error as exc:
        raise Problem(503, f"{label}，任务保存失败，本批未写入") from exc


def _review(db, sid, role, body):
    action = body.get("action")
    check(body.keys() <= {"items", "action", "note"} and action in ("archive", "return"),
          400, "批量审核只接受归档或退回、审核意见和任务清单")
    note = body.get("note", "")
    check(isinstance(note, str) and len(note) <= 1000, 400, "审核意见最多 1000 字")
    check(action != "return" or note.strip(), 400, "请填写退回意见")
    items = body.get("items")
    check(isinstance(items, list) and 1 <= len(items) <= _LIMIT, 400, "每批请选择 1 至 20 张任务")
    # 先核对整批，实际写入时仍走单笔审核的状态、权限和版本检查。
    pending = []
    seen = set()
    for line, item in enumerate(items, 1):
        tid = item.get("id") if isinstance(item, dict) else None
        check(isinstance(tid, str) and tid.strip() and tid.isprintable(),
              400, f"第 {line} 行，任务编号无效")
        label = f"第 {line} 行（任务 {tid}）"
        check(tid not in seen, 400, f"{label}，任务编号重复")
        seen.add(tid)
        check(item.keys() <= {"id", "version", "taskRevision"} and type(item.get("version")) is int
              and item["version"] > 0, 400, f"{label}，仅可提供任务编号、正整数版本和可选的任务核对值")
        record = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, tid)).fetchone()
        check(record, 404, f"{label}，本站不存在该任务")
        task = json.loads(record[0])
        check(task["version"] == item["version"], 409, f"{label}，任务版本已变更，请刷新后重选")
        check(task["status"] == "submitted", 409, f"{label}，仅可审核已提交的任务")
        pending.append((label, tid, dict(item, action=action, note=note)))
    forms = domain.imported_forms(db, sid)
    return dict(tasks=[_change(db, sid, role, *args, forms=forms) for args in pending])


def _plans(db, sid, role):
    # 只读取本站当前配置，不扫描已派任务的历史。
    catalog = standards.handle(db, "GET", sid, [], {}, role, {})
    return {plan["id"]: plan for plan in catalog["plans"]}


def _sample(db, sid, role):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(_HEADER)
    today = domain.now()[:10]
    for plan in _plans(db, sid, role).values():
        if plan["enabled"]:
            writer.writerow([sid, plan["id"], plan["version"], today, today])
    return f"巡检派单-{sid}（虚构样表）.csv", "text/csv", "\ufeff" + output.getvalue()


def _read_csv(text):
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    line = 1
    rows = []
    try:
        check(next(reader, None) == _HEADER, 400, "第 1 行表头不符，请使用巡检派单样表并保留列顺序")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells:
                continue
            check(len(rows) < _LIMIT, 400, f"第 {line} 行超过上限，每批最多导入 20 条巡检任务")
            rows.append((line, [cell.strip(" \t") for cell in cells]))
    except csv.Error:
        raise Problem(400, f"第 {line} 行 CSV 格式错误，请检查引号和分隔符") from None
    check(rows, 400, "巡检派单样表没有数据行")
    return rows


def _digest(*values):
    data = json.dumps(values, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def _inspect(db, sid, role, text):
    records = _read_csv(text)
    plans = _plans(db, sid, role)
    rows, groups = [], defaultdict(list)
    for line, cells in records:
        errors = []
        if len(cells) != len(_HEADER):
            errors.append(f"应有 5 列，实际 {len(cells)} 列，请核对巡检派单样表")
        station, pid, raw_version, start, end, *_ = cells + [""] * max(0, len(_HEADER) - len(cells))
        plan = plans.get(pid) if station == sid else None
        version = int(raw_version) if re.fullmatch(r"[1-9][0-9]{0,9}", raw_version) else None
        row = dict(line=line, stationId=station, planId=pid, planVersion=version,
                   currentVersion=plan["version"] if plan else None, planName=plan["name"] if plan else "",
                   startDate=start, endDate=end, itemCount=0, errors=errors)
        rows.append(row)
        if station != sid:
            errors.append("电站编号须为本站，不可跨站派单")
        elif not plan:
            errors.append("请填写本站已有的巡检方案编号")
        if version is None:
            errors.append("方案版本须为正整数")
        elif plan and plan["version"] != version:
            errors.append(f"方案版本不符，当前版本为 {plan['version']}，请刷新后核对")
        if plan and not plan["enabled"]:
            errors.append("巡检方案已停用")
        if not valid_day(start) or not valid_day(end):
            errors.append("请填写有效的计划开始和结束日期，格式为 YYYY-MM-DD")
        elif end < start:
            errors.append("计划结束日期不能早于开始日期")
        elif plan:
            groups[(pid, start, end)].append(row)

    duplicates = 0
    for group in groups.values():
        if len(group) > 1:
            duplicates += len(group)
            for row in group:
                row["errors"].append("文件内同一巡检方案的计划起止日期重复")

    pending = []
    for row in rows:
        if row["errors"]:
            continue
        fields = dict(planId=row["planId"], planVersion=row["planVersion"], plannedDate=row["startDate"])
        if row["endDate"] != row["startDate"]:
            fields["plannedEndDate"] = row["endDate"]
        try:
            snapshot = assignment(db, sid, role, fields)
        except Problem as exc:
            row["errors"].append(str(exc))
            continue
        row["itemCount"] = len(snapshot["inspectionItems"])
        pending.append((row["line"], fields, snapshot))
    invalid = len(rows) - len(pending)
    preview = dict(stationId=sid, total=len(rows), valid=len(pending), invalid=invalid,
                   duplicates=duplicates, rows=rows, previewId=None if invalid else _digest(sid, text, pending))
    return preview, pending


def _import(db, sid, role, body):
    preview = body.get("preview")
    check(type(preview) is bool, 400, "请指定预检或确认操作")
    fields = {"csv", "preview"} if preview else {"csv", "preview", "previewId", "requestId"}
    check(body.keys() == fields, 400, "请使用原文件和对应的预检号、请求号确认导入")
    text = body["csv"]
    check(isinstance(text, str) and text.strip(), 400, "请选择非空的巡检派单 CSV 文件")
    try:
        check(len(text.encode("utf-8")) <= 16 * 1024, 400, "CSV 文件不能超过 16 KiB")
    except UnicodeError:
        raise Problem(400, "请使用 UTF-8 编码的 CSV 文件") from None
    check("\ufffd" not in text and "\0" not in text, 400, "请检查 CSV 文件的 UTF-8 编码")
    if preview:
        return _inspect(db, sid, role, text)[0]

    request_id, preview_id = body["requestId"], body["previewId"]
    check(isinstance(request_id, str) and request_id.strip() and request_id.isprintable()
          and len(request_id) <= 128, 400, "请求号不能为空且最多 128 字")
    check(isinstance(preview_id, str) and preview_id.strip() and preview_id.isprintable(),
          400, "请先通过巡检派单预检")
    digest = _digest(sid, text, preview_id)
    # 已经成功的请求返回首次派单快照，避免后续方案修订或任务流转改变重试结果。
    saved = db.execute("SELECT digest,result FROM task_imports WHERE station=? AND request_id=?",
                       (sid, request_id)).fetchone()
    if saved:
        check(saved[0] == digest, 409, "请求号已用于其他内容，请重新预检并使用新的请求号")
        return json.loads(saved[1])

    report, pending = _inspect(db, sid, role, text)
    for row in report["rows"]:
        if row["errors"]:
            raise Problem(409, f"第 {row['line']} 行，{'，'.join(row['errors'])}，请重新预检")
    check(report["previewId"] == preview_id, 409, "文件、站点或巡检项目已变化，请重新预检")
    tasks = [_change(db, sid, role, f"第 {line} 行（方案 {data['planId']}）", None, data, snapshot)
             for line, data, snapshot in pending]
    result = dict(tasks=tasks)
    try:
        db.execute("INSERT INTO task_imports(station,request_id,digest,result) VALUES(?,?,?,?)",
                   (sid, request_id, digest, json.dumps(result, ensure_ascii=False)))
    except sqlite3.Error as exc:
        raise Problem(503, "巡检派单回执保存失败，本批未写入") from exc
    return result


def handle(db, method, sid, tail, query, role, body):
    check(sid in SCOPES.get(role, ()), 403, "无该站权限")
    check(not query and isinstance(body, dict), 400, "请勿附加查询参数")
    if tail == ["review"] and method == "POST":
        check(role == "reviewer", 403, "仅审核员可批量审核巡检任务")
        return _review(db, sid, role, body)
    if tail == ["import"] and method in ("GET", "POST"):
        check(role == "operator", 403, "仅运行员可导入巡检任务")
        return _sample(db, sid, role) if method == "GET" else _import(db, sid, role, body)
    raise Problem(404, "资源不存在")
