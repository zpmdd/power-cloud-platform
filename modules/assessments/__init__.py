"""电力云平台 · 两个细则考核。考核项和奖惩均为虚构样例，不用于结算。"""

import json
import re
from uuid import uuid4

from domain import (station_allowed, STATIONS, Problem, check, check_snapshot, note, now,
                    report_snapshot, verify_version)

from modules.evidence.images import decode

from . import progress, withdrawals
from .exports import ORIGINAL_DECIMAL, annual_csv, records_csv

NOTICE = "本机虚构台账，金额仅供核对，不参与结算"
YEAR_FIELDS = {"year", "startMonth", "endMonth"}


def _items(sid):
    return [
        {"id": sid + "-I1", "name": "数据报送", "unit": "次"},
        {"id": sid + "-I2", "name": "调节响应", "unit": "分钟"},
        {"id": sid + "-I3", "name": "预测复核", "unit": "项"},
    ]


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_records (
            stationId TEXT NOT NULL, id TEXT NOT NULL, month TEXT NOT NULL,
            itemId TEXT NOT NULL, itemName TEXT NOT NULL, unit TEXT NOT NULL,
            value INTEGER NOT NULL, kind TEXT NOT NULL, amountFen INTEGER NOT NULL,
            status TEXT NOT NULL, version INTEGER NOT NULL, registeredAt TEXT NOT NULL,
            PRIMARY KEY(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_history (
            stationId TEXT NOT NULL, recordId TEXT NOT NULL, version INTEGER NOT NULL,
            action TEXT NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL,
            PRIMARY KEY(stationId, recordId, version),
            FOREIGN KEY(stationId, recordId) REFERENCES assessments_records(stationId, id))""")
    # 随首次登记保存，旧记录没有补充材料。原有奖惩及确认版本仍由主表管理。
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_supplements (
            stationId TEXT NOT NULL, recordId TEXT NOT NULL, detail TEXT NOT NULL,
            PRIMARY KEY(stationId, recordId),
            FOREIGN KEY(stationId, recordId) REFERENCES assessments_records(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_progress (
            stationId TEXT NOT NULL, id TEXT NOT NULL, month TEXT NOT NULL,
            status TEXT NOT NULL, version INTEGER NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(stationId, id))""")
    db.execute("""
        CREATE TABLE IF NOT EXISTS assessments_progress_history (
            stationId TEXT NOT NULL, id TEXT NOT NULL, month TEXT NOT NULL,
            version INTEGER NOT NULL, detail TEXT NOT NULL,
            PRIMARY KEY(stationId, id, version),
            FOREIGN KEY(stationId, id) REFERENCES assessments_progress(stationId, id))""")
    db.execute("""CREATE INDEX IF NOT EXISTS assessments_month
                  ON assessments_records(stationId, month, status)""")
    withdrawals.initialize(db)
    for site in STATIONS:
        sid = site["id"]
        items = _items(sid)
        for month, penalty in (("2026-10", 18025), ("2026-11", 20705), ("2026-12", 12200)):
            for day, item, kind, value, amount, remark in (
                ("03", items[0], "reward", 3, 125050 if sid == "S1" else 90600, "按时完成三次报送"),
                ("05", items[1], "penalty", 8, penalty, "记录一次响应延迟"),
                ("07", items[2], "reward", 2, 40000, "完成两项预测复核"),
            ):
                rid = f"{sid}-{month}-{day}"
                inserted = _register(db, sid, rid, month, item, value, kind, amount,
                                     "operator", f"{month}-{day}T09:00:00+08:00",
                                     "虚构样例 · " + remark)
                if inserted and day == "03":
                    _confirm(db, sid, rid, 1, "reviewer", f"{month}-04T10:00:00+08:00",
                             "虚构样例 · 已核对报送记录及登记金额")


def _month(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", value),
          400, "考核月份应为 YYYY-MM")
    return value


def _filters(query, allowed):
    check(query.keys() <= allowed and all(len(v) == 1 for v in query.values()),
          400, "筛选项无效或重复")
    return {key: values[0] for key, values in query.items()}


def _year(value):
    check(isinstance(value, str) and re.fullmatch(r"[1-9][0-9]{3}", value),
          400, "考核年度应为四位年份")
    return value


def _month_number(value, label):
    check(isinstance(value, str) and re.fullmatch(r"0?[1-9]|1[0-2]", value),
          400, f"{label}应为 1 至 12 月")
    return int(value)


def _period(filters, *, annual=False):
    """明细、汇总和下载共用同一对闭区间边界，保留旧入口的默认月份与年度。"""
    if "month" in filters or (not annual and not YEAR_FIELDS.intersection(filters)):
        check(not YEAR_FIELDS.intersection(filters), 400, "单月不能与年度或月份范围同时查询")
        month = _month(filters.get("month", "2026-11"))
        return dict(periodType="month", month=month), month, month
    if "startMonth" in filters or "endMonth" in filters:
        check(YEAR_FIELDS.issubset(filters), 400, "月份范围须同时指定年度、起始月份和截止月份")
        year = _year(filters["year"])
        start = _month_number(filters["startMonth"], "起始月份")
        end = _month_number(filters["endMonth"], "截止月份")
        check(start <= end, 400, "起始月份不能晚于截止月份")
        period = dict(periodType="range", year=year, startMonth=start, endMonth=end)
        return period, f"{year}-{start:02}", f"{year}-{end:02}"
    year = _year(filters.get("year", "2026"))
    return dict(periodType="year", year=year), year + "-01", year + "-12"


def _list(db, sid, query, *, include_basis=True):
    filters = _filters(query, YEAR_FIELDS | {"month", "status", "unit", "kind", "groupStatus"})
    period, start, end = _period(filters)
    items = _items(sid)
    # 已登记的单位取自记录快照，考核项调整后仍可筛选历史单位。
    units = {item["unit"] for item in items}
    units.update(row[0] for row in db.execute(
        f"SELECT DISTINCT unit FROM assessments_records r WHERE stationId=? AND {withdrawals.ACTIVE}", (sid,)))
    # 列表和明细快照含原单数值与独立进度。附图、备注仍只在单笔详情返回。
    sql = f"""SELECT r.*, s.detail AS supplementDetail FROM assessments_records r
             LEFT JOIN assessments_supplements s ON r.stationId=s.stationId AND r.id=s.recordId
             WHERE r.stationId=? AND r.month BETWEEN ? AND ? AND {withdrawals.ACTIVE}"""
    params = [sid, start, end]
    selected = {}
    for field, allowed, message in (("status", ("pending", "confirmed"), "处理状态无效"),
                                    ("kind", ("reward", "penalty"), "奖惩类型无效"),
                                    ("unit", units, "考核单位无效")):
        if field in filters:
            check(filters[field] in allowed, 400, message)
            selected[field] = filters[field]
            sql += f" AND {field}=?"
            params.append(filters[field])
    rows = [dict(r) for r in db.execute(sql + " ORDER BY registeredAt DESC, pc_order DESC", params)]
    for row in rows:
        detail = row.pop("supplementDetail")
        if detail is not None:
            row["hasSupplement"] = True
            original = json.loads(detail).get("original")
            if original is not None:
                row["original"] = original
    current = progress.include(db, sid, start, end, rows)
    if "groupStatus" in filters:
        status = filters["groupStatus"]
        check(status in progress.LABELS or status == "unregistered", 400, "整组考核状态无效")
        selected["groupStatus"] = status
        rows = [row for row in rows if progress.matches(row, status)]
    # 即便当前结果相同，也要区分不同筛选。全站的单位候选不参与本次明细导出。
    snapshot = report_snapshot(dict(stationId=sid, **period, filters=selected, records=rows))
    report = dict(stationId=sid, **period, notice=NOTICE, supportsSupplement=True, supportsOriginal=True,
                  supportsOriginalItemName=True, supportsGroupProgress=True,
                  items=items, availableUnits=sorted(units), records=rows,
                  rewardFen=sum(r["amountFen"] for r in rows if r["kind"] == "reward"),
                  penaltyFen=sum(r["amountFen"] for r in rows if r["kind"] == "penalty"), snapshot=snapshot)
    # 组依据独立于原导出快照。逐笔筛选只选出组键，不能据筛后行认定全部成员。
    if include_basis:
        if selected.keys() & {"status", "kind", "unit"}:
            keys = {progress.group_id(row, row.get("original")) for row in rows} - {None}
            groups = progress.read_bases(db, sid, start, end, keys, current)
        else:
            groups = progress.bases(rows, current)
        report.update(supportsGroupBasis=True, groupBases=groups, supportsVerifiedGroupProgress=True,
                      supportsRecordTrace=True, supportsWithdrawal=True)
    return report


def _empty_summary(**dimensions):
    return dict(**dimensions, count=0, rewardCount=0, penaltyCount=0, rewardFen=0,
                penaltyFen=0, pendingCount=0, confirmedCount=0)


def _annual(db, sid, filters):
    period, start, end = _period(filters, annual=True)
    year = period["year"]
    months = {f"{year}-{i:02}": _empty_summary(month=f"{year}-{i:02}")
              for i in range(period.get("startMonth", 1), period.get("endMonth", 12) + 1)}
    units = {}
    total = _empty_summary()
    # 两种分组和快照取自同一批原始记录，保留合计看不出的编号和版本变化。
    rows = [dict(row) for row in db.execute(f"""
        SELECT r.* FROM assessments_records r WHERE stationId=? AND month BETWEEN ? AND ?
        AND {withdrawals.ACTIVE} ORDER BY id""", (sid, start, end))]
    for row in rows:
        unit = row["unit"]
        if unit not in units:
            units[unit] = _empty_summary(unit=unit)
        for group in (months[row["month"]], units[unit], total):
            group["count"] += 1
            group[row["kind"] + "Count"] += 1
            group[row["kind"] + "Fen"] += row["amountFen"]
            group[row["status"] + "Count"] += 1
    report = dict(stationId=sid, **period, notice=NOTICE, total=total,
                  months=list(months.values()), units=[units[key] for key in sorted(units)])
    report["snapshot"] = report_snapshot(dict(report, records=rows))
    return report


def _record(db, sid, rid, *, include_withdrawn=False):
    sql = "SELECT r.* FROM assessments_records r WHERE r.stationId=? AND r.id=?"
    if not include_withdrawn:
        sql += f" AND {withdrawals.ACTIVE}"
    row = db.execute(sql, (sid, rid)).fetchone()
    check(row, 404, "考核记录不存在")
    return dict(row)


def _detail(db, sid, rid, *, include_withdrawn=False):
    record = _record(db, sid, rid, include_withdrawn=include_withdrawn)
    record["notice"] = NOTICE
    record["history"] = [dict(r) for r in db.execute("""
        SELECT version, action, role, at, note FROM assessments_history
        WHERE stationId=? AND recordId=? ORDER BY version""", (sid, rid))]
    extra = db.execute("SELECT detail FROM assessments_supplements WHERE stationId=? AND recordId=?",
                       (sid, rid)).fetchone()
    if extra:
        record["supplement"] = json.loads(extra[0])
        if not include_withdrawn or not withdrawals.exit_event(record["history"]):
            progress.include(db, sid, record["month"], record["month"], [record])
    return record


def _trace(db, sid, rid, role):
    return withdrawals.read(db, _detail(db, sid, rid, include_withdrawn=True), role)


def _register(db, sid, rid, month, item, value, kind, amount, role, at, remark):
    result = db.execute("""
        INSERT INTO assessments_records
            (stationId,id,month,itemId,itemName,unit,value,kind,amountFen,status,version,registeredAt)
        VALUES (?,?,?,?,?,?,?,?,?,'pending',1,?)
        ON CONFLICT(stationId,id) DO NOTHING""",
        (sid, rid, month, item["id"], item["name"], item["unit"], value, kind, amount, at))
    if result.rowcount:
        db.execute("INSERT INTO assessments_history VALUES (?,?,1,'register',?,?,?)",
                   (sid, rid, role, at, remark))
    return result.rowcount


def _original(fields):
    allowed = {"unit", "reference", "itemName", "value", "amountYuan", "totalYuan"}
    check(isinstance(fields, dict) and fields.keys() <= allowed, 400, "请核对原单字段")
    check(fields.get("unit") in ("分", "电量(kWh)"), 400, "请选择原单考核单位")
    if "reference" in fields:
        ref = fields["reference"]
        check(isinstance(ref, str) and ref == ref.strip() and ref.isprintable() and 1 <= len(ref) <= 40,
              400, "请填写不超过 40 字的虚构原单标识")
    if "itemName" in fields:
        name = fields["itemName"]
        check(isinstance(name, str) and name == name.strip() and name.isprintable() and 1 <= len(name) <= 80,
              400, "原单项目名称须为 1 至 80 字的单行文本，首尾不能有空白")
    values = fields.keys() & {"value", "amountYuan", "totalYuan"}
    check(values, 400, "请至少登记一项原单数值")
    for key in values:
        check(isinstance(fields[key], str) and ORIGINAL_DECIMAL.fullmatch(fields[key]),
              400, "原单数值请用十进制文本，整数最多十二位，小数最多四位，可带正负号")
    return fields


def _supplement(fields):
    check(isinstance(fields, dict) and fields.keys() <= {"unitPrice", "remark", "attachment", "original"},
          400, "请核对考核补充资料")
    result = {}
    if "original" in fields:
        result["original"] = _original(fields["original"])
    if "unitPrice" in fields:
        price = fields["unitPrice"]
        check(isinstance(price, str) and re.fullmatch(r"(0|[1-9][0-9]{0,8})(\.[0-9]{1,4})?", price),
              400, "单价应为非负数，整数部分最多九位，小数部分最多四位")
        result["unitPrice"] = price
    if "remark" in fields:
        result["remark"] = note(fields, "remark")
    if "attachment" in fields:
        image = fields["attachment"]
        check(isinstance(image, dict), 400, "请选择考核附图")
        name, _, content = decode(image)
        check(len(name) <= 128 and len(content) <= 32 * 1024, 400, "附图限 32 KiB，名称最多 128 字符")
        result["attachment"] = dict(name=name, dataUrl=image["dataUrl"])
    return result


def _source_complete(original):
    try:
        _original(original)
        return True
    except Problem:
        return False


def _group(db, sid, month, key):
    check(re.fullmatch(r"[a-f0-9]{64}", key), 400, "请提供原单组标识")
    groups = progress.read_bases(db, sid, month, month, {key}, source_check=_source_complete)
    check(key in groups, 404, "该站该月无此原单组，请刷新核对")
    return groups[key]


def _check_initial(db, sid, month, rid, original, status):
    """单笔登记只可初始化新组，加入已有组时只能沿用其当前进度。"""
    check(isinstance(status, str) and status in progress.LABELS, 400, "请选择整组考核状态")
    key = progress.group_id(dict(stationId=sid, month=month, id=rid), original)
    existing = progress.read_bases(db, sid, month, month, {key}).get(key)
    if existing:
        current = existing["groupProgress"]
        check(current and current["status"] == status, 409,
              "该原单已有成员，请选择保留原进度，调整进度需另行核对整组")


def _registered(db, sid, rid, body, role):
    record = _detail(db, sid, rid)
    if "groupStatus" in body:
        current = record.get("groupProgress")
        if current:
            check(current["status"] == body["groupStatus"], 400, "整组已有其他进度，请选择沿用或从原单行修改")
        else:
            key = progress.group_id(record, record["supplement"]["original"])
            group = _group(db, sid, record["month"], key)
            check(group["members"] == [dict(recordId=rid, version=record["version"], status="pending")],
                  409, "原单组成员已变化，请刷新核对")
            record["groupProgress"] = progress.save(db, group, role, body, initial=True)
    return record


def _create(db, sid, role, body):
    check(body.keys() <= {"month", "itemId", "value", "kind", "amountFen", "note", "supplement", "groupStatus"})
    supplement = _supplement(body.get("supplement", {}))
    check("groupStatus" not in body or "original" in supplement, 400, "请先登记原单")
    month = _month(body.get("month"))
    item_id = body.get("itemId")
    check(isinstance(item_id, str) and item_id.strip(), 400, "请选择考核项")
    item = next((i for i in _items(sid) if i["id"] == item_id), None)
    check(item, 404, "考核项不存在")
    value, amount = body.get("value"), body.get("amountFen")
    check(type(value) is int and 1 <= value <= 999999999, 400, "考核值应为 1 至 999999999 的整数")
    check(type(amount) is int and 1 <= amount <= 999999999, 400, "金额应为 1 至 999999999 的整数分")
    kind = body.get("kind")
    check(kind in ("reward", "penalty"), 400, "请选择奖励或惩罚")
    rid = uuid4().hex
    if "groupStatus" in body:
        _check_initial(db, sid, month, rid, supplement["original"], body["groupStatus"])
    inserted = _register(db, sid, rid, month, item, value, kind, amount, role, now(), note(body))
    check(inserted, 409, "登记编号已存在，请刷新")
    if supplement:
        db.execute("""INSERT INTO assessments_supplements(stationId, recordId, detail)
                      VALUES (?, ?, ?)""", (sid, rid, json.dumps(supplement, ensure_ascii=False)))
    return _registered(db, sid, rid, body, role)


def _attach_original(db, sid, role, body):
    """待处理记录可独立补登一次原单，不改已有台账数值或其他材料。"""
    check(body.keys() - {"groupStatus"} == {"recordId", "version", "original", "note"})
    rid = body["recordId"]
    check(isinstance(rid, str) and 1 <= len(rid) <= 224)
    original = _original(body["original"])
    remark = note(body)
    record = _detail(db, sid, rid)
    version = record["version"]
    verify_version(body, version)
    fields = record.get("supplement", {})
    check("original" not in fields, 409, "该笔已登记原单，请刷新核对")
    if "groupStatus" in body:
        _check_initial(db, sid, record["month"], rid, original, body["groupStatus"])
    changed = db.execute(f"""
        UPDATE assessments_records r SET version=version+1
        WHERE stationId=? AND id=? AND version=? AND status='pending' AND {withdrawals.ACTIVE}""",
        (sid, rid, version))
    check(changed.rowcount == 1, 409, "记录已变更或已确认，请刷新")
    detail = json.dumps(dict(fields, original=original), ensure_ascii=False)
    if "supplement" in record:
        db.execute("UPDATE assessments_supplements SET detail=? WHERE stationId=? AND recordId=?",
                   (detail, sid, rid))
    else:
        db.execute("INSERT INTO assessments_supplements(stationId, recordId, detail) VALUES (?, ?, ?)",
                   (sid, rid, detail))
    db.execute("INSERT INTO assessments_history VALUES (?,?,?,'original',?,?,?)",
               (sid, rid, version + 1, role, now(), remark))
    return _registered(db, sid, rid, body, role)


def _confirm(db, sid, rid, version, role, at, remark):
    changed = db.execute(f"""
        UPDATE assessments_records r SET status='confirmed', version=version+1
        WHERE stationId=? AND id=? AND status='pending' AND version=? AND {withdrawals.ACTIVE}""",
        (sid, rid, version))
    check(changed.rowcount == 1, 409, "记录已变更或已确认，请刷新")
    db.execute("INSERT INTO assessments_history VALUES (?,?,?,'confirm',?,?,?)",
               (sid, rid, version + 1, role, at, remark))


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method == "GET" and tail[:1] == ["groups"] and len(tail) >= 2 and tail[2:] in ([], ["history"]):
        month = _month(_filters(query, {"month"}).get("month"))
        group = _group(db, sid, month, tail[1])
        if len(tail) == 3:
            return progress.history(db, group)
        blocked = progress.block_reason(group)
        return dict(group, supportsVerifiedGroupProgress=True, progressBlockReason=blocked,
                    canChangeProgress=role == "operator" and not blocked)
    if method == "GET" and tail in ([], ["export"], ["annual"], ["annual", "export"]):
        export = "export" in tail
        params = query.copy()
        requested = params.pop("snapshot", None) if export else None
        group = None
        if "annual" in tail:
            filters = _filters(params, YEAR_FIELDS | {"group"} if export else YEAR_FIELDS)
            group = filters.pop("group", "month")
            check(group in ("month", "unit"), 400, "汇总方式无效")
            report = _annual(db, sid, filters)
        else:
            report = _list(db, sid, params, include_basis=not export)
        if not export:
            return report
        check_snapshot(requested, report["snapshot"])
        return annual_csv(report, group) if group else records_csv(report)
    check(not query, 400, "该操作不接受筛选项")
    if method == "GET" and len(tail) == 2 and tail[1] == "trace":
        return _trace(db, sid, tail[0], role)
    if method == "GET" and len(tail) == 1:
        return _detail(db, sid, tail[0])
    if method == "POST":
        if len(tail) == 3 and tail[0] == "groups" and tail[2] == "progress":
            check(role == "operator", 403, "仅运行员可登记整组进度")
            if not db.in_transaction:
                db.begin_write()
            month = _month(body.get("month"))
            group = _group(db, sid, month, tail[1])
            saved = progress.save(db, group, role, body)
            return dict(stationId=sid, month=month, groupId=group["groupId"], **saved)
        if not tail:
            check(role == "operator", 403, "仅运行员可登记")
            check("progressVersion" not in body, 409,
                  "仅凭单笔编号不能修改整组进度，请更新页面后核对全部成员并填写原因")
            if not db.in_transaction:
                db.begin_write()
            if "recordId" in body:
                return _attach_original(db, sid, role, body)
            # 仅该入口成功初登后留证。初始化共用 _register，旧登记和补登均不得反推来源。
            record = _create(db, sid, role, body)
            withdrawals.remember(db, record)
            return record
        if len(tail) == 2 and tail[1] == "withdraw":
            check(role == "operator", 403, "仅运行员可撤回单笔考核误录")
            if not db.in_transaction:
                db.begin_write()
            withdrawals.save(db, _trace(db, sid, tail[0], role), role, body)
            return _trace(db, sid, tail[0], role)
        if len(tail) == 2 and tail[1] == "confirm":
            check(role == "reviewer", 403, "仅审核员可确认处理")
            check(body.keys() <= {"version", "note"})
            if not db.in_transaction:
                db.begin_write()
            record = _record(db, sid, tail[0])
            verify_version(body, record["version"])
            _confirm(db, sid, tail[0], record["version"], role, now(), note(body))
            return _detail(db, sid, tail[0])
    raise Problem(404, "资源不存在")
