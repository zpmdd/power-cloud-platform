"""虚构生产方案清单与直接下达样表。预检不持久化文件或工单。"""
import calendar
import csv
import hashlib
import io
import re
import unicodedata

from domain import Problem, check

from . import templates


_HEADER = ("电站编号", "生产方案编号", "方案版本", "计划开始日期", "计划结束日期")
_PLAN_HEADER = ("电站编号", "生产方案编号", "方案名称", "任务标题", "类别",
                "执行周期", "执行月份", "方案版本", "执行项数", "方案说明")
_MAX_BYTES = 16 * 1024
_MAX_ROWS = 20


def _cell(value):
    # 名称等文本可由运行员维护，导出时避免表格软件把内容解释为公式。
    if isinstance(value, str):
        value = value.replace("\0", "")
        if unicodedata.normalize("NFKC", value).lstrip("\ufeff \r\n\t").startswith(("=", "+", "-", "@")):
            return "'" + value
    return value


def _download(name, header, rows):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(header)
    for row in rows:
        writer.writerow([_cell(value) for value in row])
    return name, "text/csv", "\ufeff" + output.getvalue()


def export(sid, plans, *, show_availability=False):
    header = _PLAN_HEADER + ("派用状态",) if show_availability else _PLAN_HEADER

    def cells(p):
        row = [p["stationId"], p["id"], p["name"], p["title"], p["category"], p["cycle"],
               "、".join(map(str, p["months"])), p["version"], len(p["items"]), p["description"]]
        if show_availability:
            row.append("可新派" if templates.available(p) else "已停止新派")
        return row

    return _download(f"生产方案清单-{sid}（虚构）.csv", header, map(cells, plans))


def sample(sid, plans):
    rows = []
    for plan in plans:
        if not templates.available(plan) or not plan["months"] or not plan["items"]:
            continue
        month = 11 if 11 in plan["months"] else plan["months"][0]
        period = f"2026-{month:02}"
        rows.append((plan["stationId"], plan["id"], plan["version"],
                     period + "-01", f"{period}-{calendar.monthrange(2026, month)[1]}"))
        if len(rows) == 2:
            break
    check(rows, 404, "本站暂无可下达的生产方案，请先维护方案")
    return _download(f"生产任务直接下达虚构样表-{sid}.csv", _HEADER, rows)


def read(sid, body):
    preview = body.get("preview")
    check(type(preview) is bool, 400, "请指定预检或确认下达")
    fields = {"csv", "preview"} if preview else {"csv", "preview", "previewId", "requestId"}
    check(body.keys() - {"project"} == fields, 400, "请先预检，确认时提供原文件、预检编号和请求标识")
    text = body["csv"]
    check(isinstance(text, str) and text.strip(), 400, "请选择非空的生产任务 CSV 文件")
    try:
        content = text.encode("utf-8")
    except UnicodeError:
        raise Problem(400, "请使用 UTF-8 编码的 CSV 文件") from None
    check(len(content) <= _MAX_BYTES, 400, "生产任务 CSV 文件不能超过 16 KiB")
    check("\ufffd" not in text and "\0" not in text, 400, "请检查生产任务 CSV 文件的 UTF-8 编码")
    # 文件内含逐行方案版本。确认还会按本站现值重验，不依赖预检结果授权。
    preview_id = hashlib.sha256(b"production\0" + sid.encode() + b"\0" + content).hexdigest()
    if not preview:
        check(isinstance(body["previewId"], str) and body["previewId"].strip(), 400, "请先完成预检")
        check(body["previewId"] == preview_id, 409, "电站或文件与预检不符，请重新预检")
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    rows = []
    line = 1
    try:
        check(next(reader, None) == list(_HEADER), 400, "第 1 行表头不符，请使用生产任务直接下达虚构样表")
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            check(len(rows) < _MAX_ROWS, 400, f"第 {line} 行超限，每批最多 20 条生产任务")
            rows.append((line, cells))
    except csv.Error:
        raise Problem(400, f"第 {line} 行 CSV 格式错误，请检查引号和分隔符") from None
    check(rows, 400, "样表中没有生产任务数据行")
    return rows, preview_id


def inspect(sid, rows, preview_id, load_plan, snapshot):
    report, snapshots, groups = [], [], {}
    for line, cells in rows:
        station, key, version, start, end = (v.strip() for v in (cells + [""] * 5)[:5])
        number = int(version) if re.fullmatch("[1-9][0-9]{0,15}", version) else None
        errors = []
        row = dict(line=line, stationId=station, planId=key, planVersion=number, currentVersion=None,
                   planName="", title="", startDate=start, endDate=end, errors=errors)
        report.append(row)
        if len(cells) != len(_HEADER):
            errors.append(f"应有 5 列，实际 {len(cells)} 列")
            continue
        if any("\r" in v or "\n" in v for v in cells):
            errors.append("单元格不能包含换行")
        if station != sid:
            errors.append("电站编号与当前站不符，请仅导入本站任务" if station else "请填写电站编号")
        if not key:
            errors.append("请填写生产方案编号")
        if number is None or number > 2**53 - 1:
            row["planVersion"] = None
            errors.append("方案版本应为正整数")
        if not start or not end:
            errors.append("请填写计划开始日期和结束日期")
        if key and start and end:
            groups.setdefault((station, key, start, end), []).append(row)
        if station != sid or not key:
            continue
        try:
            plan = load_plan(key)
        except Problem as exc:
            if exc.status != 404:
                raise
            errors.append("本站不存在该生产方案，请核对方案编号和所属电站")
            continue
        row.update(planName=plan["name"], title=plan["title"], currentVersion=plan["version"])
        if not errors:
            try:
                templates.require_available(plan)
                snapshots.append(snapshot(plan, row))
            except Problem as exc:
                errors.append(str(exc))

    duplicates = 0
    for group in groups.values():
        if len(group) > 1:
            duplicates += len(group)
            for row in group:
                other = group[1] if row is group[0] else group[0]
                row["errors"].append(f"与第 {other['line']} 行的方案及起止日期重复")
    invalid = sum(bool(row["errors"]) for row in report)
    return dict(stationId=sid, rows=report, total=len(report), valid=len(report) - invalid,
                invalid=invalid, duplicates=duplicates, previewId=None if invalid else preview_id), snapshots
