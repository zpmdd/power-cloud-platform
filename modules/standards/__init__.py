"""电力云平台 · 虚构巡检配置。为派单提供固定版本的标准，已派任务只读。"""
import json
import re
from uuid import uuid4

from domain import Problem, station_allowed, STATIONS, check, devices, now, plans, register_plan, verify_version
from modules.inspections.dispatch import assigned_day, dispatch_counts, withdrawal_check


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS standards_versions(
            station TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
            version INTEGER NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(station, kind, id, version))""")
    seed_stations(db, STATIONS)


def seed_stations(db, stations):
    for site in stations:
        sid = site["id"]
        for index, (device, cycle, items) in enumerate(_examples(), 1):
            key = f"{sid}-STD{index}"
            data = dict(name=f"{device}资料核对（虚构）", deviceType=device,
                        inspectionType="日常巡检", sortOrder=index * 10, items=items)
            _append(db, sid, "standard", key, 1, data, "seed", "虚构标准样例")
            pid = f"{sid}-P{index}"
            if any(plan["id"] == pid for plan in plans(sid)):
                config = dict(workPlan="设备资料巡检（虚构）", cycle=cycle,
                              enabled=True, bindings=[dict(id=key, version=1)])
                _append(db, sid, "plan", pid, 1, config, "seed", "虚构方案配置")


def _examples():
    # 仅演示虚构台账与示意图的填写方式。
    return [
        ("逆变器", "每日", [
            dict(target="设备卡片", name="编号一致性", standard="卡片编号与示意图标记一致",
                 method="比对两处样例编号", inputType="choice",
                 options=["一致", "不一致", "无法辨认"], example="一致"),
            dict(target="示意图", name="标记数量", standard="计入图中全部逆变器标记",
                 method="按图例统计标记个数", inputType="number", options=[], example="4"),
            dict(target="设备卡片", name="备注", standard="注明样例编号及备注内容",
                 method="摘录卡片文字", inputType="text", options=[], example="示例 01，标记清晰"),
        ]),
        ("箱变", "每周", [
            dict(target="设备卡片", name="资料完整性", standard="核对样例中可辨认的字段",
                 method="勾选图中已有字段", inputType="multiChoice",
                 options=["编号", "型号", "名称"], example="编号、名称"),
            dict(target="外观示意图", name="图例说明", standard="记录图例中的外观描述",
                 method="摘录示意图文字", inputType="text", options=[], example="蓝色标记"),
        ]),
    ]


def _append(db, sid, kind, key, version, data, role, reason):
    record = dict(data, stationId=sid, id=key, version=version, role=role, reason=reason, at=now())
    inserted = db.execute("""
        INSERT INTO standards_versions(station,kind,id,version,data) VALUES(?,?,?,?,?)
        ON CONFLICT(station,kind,id,version) DO NOTHING""",
        (sid, kind, key, version, json.dumps(record, ensure_ascii=False)))
    check(inserted.rowcount == 1 or role == "seed", 409, "版本已更新，请重新加载")
    return record


def _versions(db, sid, kind, key, version=None, history=False):
    sql = "SELECT data FROM standards_versions WHERE station=? AND kind=? AND id=?"
    args = [sid, kind, key]
    if version is not None:
        sql += " AND version=?"
        args.append(version)
    sql += " ORDER BY version DESC"
    if not history:
        sql += " LIMIT 1"
    rows = [json.loads(row[0]) for row in db.execute(sql, args)]
    check(rows, 404, "配置或版本不存在")
    return rows if history else rows[0]


def _current(db, sid, kind):
    rows = db.execute("""
        SELECT v.data FROM standards_versions v
        WHERE v.station=? AND v.kind=? AND v.version=(
            SELECT MAX(s.version) FROM standards_versions s
            WHERE s.station=v.station AND s.kind=v.kind AND s.id=v.id)""", (sid, kind))
    return [json.loads(row[0]) for row in rows]


def _types(sid):
    return list(dict.fromkeys(device["type"] for device in devices(sid)))


def _text(value, label, limit=80, optional=False):
    check(isinstance(value, str) and len(value) <= limit and (optional or value.strip()),
          400, f"{label}须填写有效文本，最多 {limit} 字")
    check(not re.search(r"[\x00-\x1f\ud800-\udfff]", value.strip()), 400, f"{label}须为单行文本")
    return value.strip()


def _item(raw, index, objects):
    prefix = f"第 {index} 项"
    fields = {"target", "name", "standard", "method", "inputType", "options", "example",
              "project", "displayType", "photoMark", "inspectionObject"}
    check(isinstance(raw, dict) and raw.keys() <= fields, 400, prefix + "字段无效")
    kind = raw.get("inputType")
    check(kind in ("choice", "multiChoice", "number", "text"), 400, prefix + "填报类型无效")
    options = raw.get("options", [])
    check(isinstance(options, list), 400, prefix + "选项必须为数组")
    example = raw.get("example", "")
    if kind == "number":
        # Match the task answer format on new revisions only. Historical snapshots stay unchanged.
        hint = (prefix + "数值示例请重新填写或留空。可带负号，整数部分 1 至 12 位，"
                "可选小数部分 1 至 6 位，不支持科学计数法。")
        check(isinstance(example, str), 400, hint)
        example = example.strip()
        check(not example or re.fullmatch(r"-?[0-9]{1,12}(?:[.][0-9]{1,6})?", example), 400, hint)
    else:
        example = _text(example, prefix + "填写示例", 160, optional=True)
    if kind in ("choice", "multiChoice"):
        check(2 <= len(options) <= 12, 400, prefix + "须有 2 至 12 个选项")
        options = [_text(option, prefix + "选项", 32) for option in options]
        check(len(set(options)) == len(options) and not any("、" in opt for opt in options),
              400, prefix + "选项不能重复或含顿号")
        if example:
            values = example.split("、") if kind == "multiChoice" else [example]
            check(len(set(values)) == len(values) and set(values) <= set(options),
                  400, prefix + "填写示例须从选项中选择，多选用顿号分隔")
    else:
        check(not options, 400, prefix + "文本或数值填报不应有选项")
    item = dict(target=_text(raw.get("target"), prefix + "巡视对象"),
                name=_text(raw.get("name"), prefix + "填报项名称"),
                standard=_text(raw.get("standard"), prefix + "巡视标准", 300),
                method=_text(raw.get("method"), prefix + "巡视方法", 300),
                inputType=kind, options=options, example=example)
    if "inspectionObject" in raw:
        check(raw["inspectionObject"] in objects, 400, prefix + "请选择本站适用设备或本标准已登记的区域，或清空归属")
        item["inspectionObject"] = raw["inspectionObject"]
    # 任务仍需非空名称。未分层的标准可显式省去巡视项目，不改变旧版填报协议。
    if "project" in raw:
        project = _text(raw["project"], prefix + "巡视项目", optional=True)
        if project != item["name"]:
            item["project"] = project
    if "displayType" in raw:
        check((raw["displayType"], kind) in (("check", "multiChoice"), ("dropdown", "choice")),
              400, prefix + "填报样式与类型不符")
        item["displayType"] = raw["displayType"]
    check(type(raw.get("photoMark", False)) is bool, 400, prefix + "相机标识无效")
    if raw.get("photoMark"):
        item["photoMark"] = True
    return item


def _reference_open(standard):
    # 旧版没有停止标记。空框架仍可维护，引用时另核所选版本的项目。
    return standard.get("referenceStopped", False) is False


def _save_standard(db, sid, key, body, role):
    fields = {"name", "sortOrder", "inspectionType", "deviceType", "items", "reason", "groupName", "inspectionAreas"}
    version = 1
    previous = {}
    if key is not None:
        fields.add("version")
        previous = _versions(db, sid, "standard", key)
        verify_version(body, previous["version"])
        check(_reference_open(previous), 409, "巡检标准已停止新引用，原编号仅可查阅")
        version = previous["version"] + 1
        check("items" in body, 400, "请提供完整巡视项目列表")
    check(body.keys() <= fields, 400, "标准字段无效")
    name = _text(body.get("name"), "标准名称")
    order = body.get("sortOrder")
    check(type(order) is int and 0 <= order <= 9999, 400, "排序号须为 0 至 9999 的整数")
    check(body.get("deviceType") in _types(sid), 400, "请选择本站设备类型")
    raw = body.get("items", [])
    check(isinstance(raw, list) and len(raw) <= 30, 400, "巡视项目须为列表且最多 30 项")
    data = dict(name=name, deviceType=body["deviceType"], sortOrder=order,
                inspectionType=_text(body.get("inspectionType"), "巡检类型", 32))
    if data["inspectionType"] == "区域":
        areas = body.get("inspectionAreas", previous.get("inspectionAreas", []))
        check(isinstance(areas, list) and len(areas) <= 100, 400, "巡检区域最多 100 个")
        if areas:
            labels = [_text(area, "巡检区域") for area in areas]
            check(len(labels) == len(set(labels)), 400, "巡检区域不能重复")
            data["inspectionAreas"] = labels
        objects = [dict(kind="area", name=area) for area in data.get("inspectionAreas", [])]
    else:
        check("inspectionAreas" not in body, 400, "只有区域巡检可填写巡检区域")
        objects = [dict(kind="device", id=device["id"], name=device["name"])
                   for device in devices(sid) if device["type"] == data["deviceType"]]
    items = [_item(item, i, objects) for i, item in enumerate(raw, 1)]
    keys = set()
    for item in items:
        owner = item.get("inspectionObject", {})
        keys.add((owner.get("id", owner.get("name")), item["target"], item["name"]))
    check(len(keys) == len(items), 400, "同一归属和巡视对象的填报项名称不能重复")
    data["items"] = items
    group = _text(body.get("groupName", previous.get("groupName", "")), "标准分组", optional=True)
    if group:
        data["groupName"] = group
    reason = _text(body.get("reason", "" if key else "新建标准"), "变更说明", 200)
    for other in _current(db, sid, "standard"):
        if other["id"] != key:
            check(name.casefold() != other["name"].casefold(), 400, "本站已有同名标准")
    if key is not None:
        check(any(previous.get(k) != data.get(k) for k in data.keys() | {"groupName", "inspectionAreas"}),
              400, "标准内容未变更")
    return _append(db, sid, "standard", key or (sid + "-" + uuid4().hex), version, data, role, reason)


def _retained_standard(current):
    # 保留原项目及顺序，空框架也可留版，不按今天的设备或区域重新生成项目。
    check(_reference_open(current), 409, "巡检标准已停止新引用，原编号仅可查阅")
    check(type(current.get("version")) is int and current["version"] > 0
          and isinstance(current.get("items"), list), 409, "巡检标准原版本或项目资料不完整，请核对")
    _text(current.get("name"), "巡检标准名称")
    return dict(current, version=current["version"] + 1, previousVersion=current["version"],
                referenceStopped=True, confirmed=True)


def _stop_references(db, sid, key, body, role):
    fields = {"stationId", "id", "name", "version", "confirmed", "reason"}
    check(body.keys() == fields and body["confirmed"] is True, 400, "请核对并确认单条巡检标准停止新引用")
    current = _versions(db, sid, "standard", key)
    check(body["stationId"] == sid == current.get("stationId") and body["id"] == key == current.get("id")
          and body["name"] == current.get("name"),
          409, "所选巡检标准与本站原件不符，请刷新核对")
    verify_version(body, current.get("version"))
    reason = _text(body["reason"], "停止新引用原因", 200)
    data = _retained_standard(current)
    return _append(db, sid, "standard", key, data["version"], data, role, reason)


def _plans(db, sid, *, removed=False):
    return _plan_directory(sid, _current(db, sid, "plan"), plans(sid, db), removed=removed)


def _plan_directory(sid, latest, names, *, removed):
    # 先合并最新版与原名称，再分目录。提前过滤会把移出版误作未配置的零版。
    configured = {row["id"]: row for row in latest}
    result = []
    for plan in names:
        current = configured.get(plan["id"], dict(stationId=sid, version=0, enabled=False,
                                                  cycle="每日", workPlan="", bindings=[]))
        row = dict(current, **plan)
        if removed is None or row.get("removed", False) is removed:
            result.append(row)
    return result


def _bound(db, sid, bindings):
    check(isinstance(bindings, list) and 1 <= len(bindings) <= 12, 400, "请选择 1 至 12 个巡检标准")
    seen = set()
    result = []
    for ref in bindings:
        check(isinstance(ref, dict) and ref.keys() == {"id", "version"}
              and isinstance(ref["id"], str) and type(ref["version"]) is int
              and 1 <= ref["version"] <= 2147483647, 400, "标准引用无效")
        check(_text(ref["id"], "标准编号") == ref["id"], 400, "标准编号无效")
        check(ref["id"] not in seen, 400, "请勿重复引用同一标准")
        seen.add(ref["id"])
        standard = _versions(db, sid, "standard", ref["id"], ref["version"])
        check(standard["items"], 400, "不可引用没有巡视项目的标准版本")
        result.append(standard)
    return result


def _create_plan(db, sid, name, data, role, reason):
    # 目录和首版必须同时保存。外层调用者捕获异常后仍可继续自己的事务。
    nested = db.in_transaction
    if nested:
        db.execute("SAVEPOINT standards_create_plan")
    else:
        db.begin_write()
    try:
        plan = register_plan(db, sid, name)
        saved = _append(db, sid, "plan", plan["id"], 1, data, role, reason)
    except Exception:
        if nested:
            db.execute("ROLLBACK TO standards_create_plan")
        else:
            db.rollback()
        raise
    finally:
        if nested:
            db.execute("RELEASE standards_create_plan")
    return dict(saved, name=plan["name"])


def _verify_editable_plan(body, plan):
    verify_version(body, plan["version"])
    check(not plan.get("removed"), 409, "巡检方案已移出目录，仅可查阅")


def _retained_configuration(plan):
    """仅复制当前方案原值，启停状态和引用版本都属于留存内容。"""
    count = plan.get("plannedExecutionCount")
    check(type(plan.get("enabled")) is bool and plan.get("removed", False) is False
          and plan.get("cycle") in ("每日", "每周", "每月", "每季", "每年")
          and (count is None or type(count) is int and 0 <= count <= 9007199254740991),
          409, "当前巡检方案配置不完整或已移出，请刷新核对")
    _text(plan.get("name"), "巡检方案名称")
    _text(plan.get("workPlan"), "生产工作计划")
    _text(plan.get("description", ""), "方案描述", 300, optional=True)
    return dict(plan, removed=True, confirmed=True)


def _remove_plan(db, sid, plan, body, role):
    fields = {"stationId", "id", "name", "version", "confirmed", "reason"}
    check(body.keys() == fields and body["confirmed"] is True, 400, "请核对并确认移出单份巡检方案")
    check(body["stationId"] == sid == plan.get("stationId") and body["id"] == plan["id"]
          and body["name"] == plan["name"], 409, "所选巡检方案与本站原件不符，请刷新核对")
    check(type(plan.get("version")) is int and plan["version"] > 0, 409, "仅可移出已有正式版本的巡检方案")
    _verify_editable_plan(body, plan)
    reason = _text(body["reason"], "移出原因", 200)
    data = _retained_configuration(plan)
    originals = _bound(db, sid, plan.get("bindings"))
    for ref, standard in zip(plan["bindings"], originals):
        check(standard.get("stationId") == sid and standard.get("id") == ref["id"]
              and standard.get("version") == ref["version"] and isinstance(standard["items"], list),
              409, "巡检方案的原标准版本不符，请核对")
    saved = _append(db, sid, "plan", plan["id"], plan["version"] + 1, data, role, reason)
    return dict(saved, canAssign=False)


def _current_binding(plan, ref):
    return plan is not None and not plan.get("removed") and ref in plan["bindings"]


def _save_plan(db, sid, current, body, role, *, latest_by_id=None):
    creating = current is None
    if not creating:
        _verify_editable_plan(body, current)
    fields = {"workPlan", "cycle", "enabled", "bindings", "reason", "name" if creating else "version"}
    optional = {"description", "plannedExecutionCount"}
    check(body.keys() - optional == fields, 400, "请提交完整方案配置")
    check(type(body["enabled"]) is bool, 400, "方案启用状态无效")
    check(body["cycle"] in ("每日", "每周", "每月", "每季", "每年"), 400, "请选择执行周期")
    _bound(db, sid, body["bindings"])
    for ref in body["bindings"]:
        # 沿用同号同版与位置、启停无关。新增或换版即使指定历史版，也要核对当前状态。
        if _current_binding(current, ref):
            continue
        latest = (latest_by_id or {}).get(ref["id"]) or _versions(db, sid, "standard", ref["id"])
        # 新建方案的 409 已用于重名，未选到有效标准按引用参数错误处理。
        check(_reference_open(latest), 400 if creating else 409, "巡检标准已停止新引用，不能新增绑定或更换版本")
    data = dict(bindings=body["bindings"], enabled=body["enabled"], cycle=body["cycle"],
                workPlan=_text(body["workPlan"], "生产工作计划"))
    description = _text(body.get("description", (current or {}).get("description", "")), "方案描述", 300, optional=True)
    if description:
        data["description"] = description
    # 计划数随方案版本保存，旧客户端或仅更新引用时保留原值，显式 null 才清除。
    count = body.get("plannedExecutionCount", (current or {}).get("plannedExecutionCount"))
    if count is not None:
        check(type(count) is int and 0 <= count <= 9007199254740991,
              400, "计划执行数须为 0 至 9007199254740991 的整数")
        data["plannedExecutionCount"] = count
    if not creating:
        check(any(current.get(k) != data.get(k) for k in data.keys() | optional), 400, "方案配置未变更")
    reason = _text(body["reason"], "变更说明", 200)
    if creating:
        return _create_plan(db, sid, body["name"], data, role, reason)
    saved = _append(db, sid, "plan", current["id"], current["version"] + 1, data, role, reason)
    return dict(saved, name=current["name"])


def _update_references(db, sid, plan, body, role):
    """只替换核对过的引用。不能把未预览的并发修订带入下一版方案。"""
    _verify_editable_plan(body, plan)
    check(body.keys() == {"version", "bindings", "reason"}, 400, "仅可提交方案版本、选中引用和变更说明")
    pinned = {ref["id"]: ref["version"] for ref in plan["bindings"]}
    latest_by_id = {}
    for standard in _bound(db, sid, body["bindings"]):
        key = standard["id"]
        check(key in pinned, 400, "只能更新本方案已引用的标准")
        latest_by_id[key] = _versions(db, sid, "standard", key)
        check(latest_by_id[key]["version"] == standard["version"], 409, "标准版本已变化，请重新核对最新版")
        check(standard["version"] > pinned[key], 400, "请仅选择有新版的标准")
        pinned[key] = standard["version"]
    return _save_plan(db, sid, plan, dict(
        version=plan["version"], workPlan=plan["workPlan"], cycle=plan["cycle"],
        enabled=plan["enabled"], reason=body["reason"],
        bindings=[dict(id=key, version=version) for key, version in pinned.items()]), role, latest_by_id=latest_by_id)


def _detail(db, sid, plan, version=None):
    row = _versions(db, sid, "plan", plan["id"], version) if version is not None else plan
    standards = _bound(db, sid, row["bindings"]) if row["bindings"] else []
    return dict(row, name=plan["name"], standards=standards)


def _reference_changes(plan, bindings, latest):
    updates, stopped = [], []
    for ref in bindings:
        standard = latest[ref["id"]]
        if not _reference_open(standard):
            stopped.append(dict(ref, stoppedVersion=standard["version"], currentBinding=_current_binding(plan, ref)))
        elif standard["version"] > ref["version"]:
            updates.append(standard)
    return dict(updates=updates, stoppedReferences=stopped)


def _impact(db, sid, plan, version):
    # 实时统计与候选新版独立返回，保持派单详情和历史快照不变。
    selected = _detail(db, sid, plan, version)
    previous = None
    if selected["version"] > 1:
        previous = _detail(db, sid, plan, selected["version"] - 1)
    latest = {ref["id"]: _versions(db, sid, "standard", ref["id"]) for ref in selected["bindings"]}
    changes = _reference_changes(plan, selected["bindings"], latest)
    tasks = _impact_tasks(db, sid, selected["id"])
    return dict(plan=selected, previous=previous, **changes, **_impact_counts(selected, tasks))


def _impact_tasks(db, sid, plan_id):
    retained = withdrawal_check(db, sid)
    for key, raw in db.execute("SELECT id,data FROM tasks WHERE station=?", (sid,)):
        task = json.loads(raw)
        if task["planId"] != plan_id:
            continue
        check(task.get("stationId", sid) == sid and task.get("id", key) == key,
              409, "巡检任务与本站原号不一致，请核对")
        try:
            task["withdrawn"] = retained(key, task)
        except Problem as exc:
            if exc.status != 409:
                raise
            # 旧单可能只留有方案和标准引用。保留已知影响，不据此判为有效或已撤派。
            task["withdrawn"] = None
        yield task


def _impact_counts(selected, tasks):
    counts = {(ref["id"], ref["version"]): 0 for ref in selected["bindings"]}
    total = matched = unversioned = withdrawn = unverified = 0
    for task in tasks:
        if task["planId"] != selected["id"]:
            continue
        total += 1
        withdrawn += task.get("withdrawn") is True
        unverified += task.get("withdrawn", False) is None
        assigned = task.get("planVersion")
        if type(assigned) is not int or assigned <= 0:
            unversioned += 1
        elif assigned == selected["version"]:
            matched += 1
        # 每张单同一标准版本只算一次，缺少项目快照时不根据方案反推。
        refs = {(item["standardId"], item["standardVersion"])
                for item in task.get("inspectionItems") or []
                if isinstance(item, dict) and isinstance(item.get("standardId"), str)
                and type(item.get("standardVersion")) is int}
        for key in counts.keys() & refs:
            counts[key] += 1
    split = (dict(unverifiedCount=unverified, issuedCount=None, effectiveCount=None, withdrawnCount=None)
             if unverified else dispatch_counts(total, withdrawn))
    return dict(taskCount=total, versionTaskCount=matched, unversionedTaskCount=unversioned, **split,
                referenceCounts=[dict(id=k, version=v, taskCount=n) for (k, v), n in counts.items()])


def _filters(query, allowed):
    check(query.keys() <= allowed, 400, "不支持该查询条件")
    result = {}
    for key, values in query.items():
        check(len(values) == 1, 400, "每项查询条件只能填写一次")
        result[key] = _text(values[0], "查询条件")
    return result


def _standard_summary(standard):
    row = standard.copy()
    row["itemCount"] = len(row.pop("items"))
    row["canReference"] = _reference_open(row) and row["itemCount"] > 0
    return row


def _catalog(db, sid, query):
    params = _filters(query, {"q", "deviceType", "planId"})
    types = _types(sid)
    configs = _plans(db, sid)
    if "deviceType" in params:
        check(params["deviceType"] in types, 400, "本站无此设备类型")
    refs = None
    if "planId" in params:
        plan = next((p for p in configs if p["id"] == params["planId"]), None)
        check(plan, 400, "本站无此方案")
        refs = {ref["id"] for ref in plan["bindings"]}
    word = params.get("q", "").casefold()
    rows = []
    for row in _current(db, sid, "standard"):
        if refs is not None and row["id"] not in refs:
            continue
        if "deviceType" in params and row["deviceType"] != params["deviceType"]:
            continue
        if word not in row["name"].casefold() and word not in row["id"].casefold():
            continue
        rows.append(_standard_summary(row))
    rows.sort(key=lambda s: (s["sortOrder"], s["name"], s["id"]))
    return dict(stationId=sid, deviceTypes=types, plans=configs, items=rows)


def _plan_list(db, sid, query):
    params = _filters(query, {"month", "enabled", "q", "removed"})
    month = params.get("month")
    if month:
        check(re.fullmatch(r"[1-9][0-9]{3}-(0[1-9]|1[0-2])", month), 400, "月份无效")
    if "enabled" in params:
        check(params["enabled"] in ("true", "false"), 400, "启用状态无效")
    removed = params.get("removed", "false")
    check(removed in ("true", "false"), 400, "移出状态无效")
    word = params.get("q", "").casefold()
    rows = {}
    for plan in _plans(db, sid, removed=removed == "true"):
        if "enabled" in params and plan["enabled"] != (params["enabled"] == "true"):
            continue
        if word not in plan["name"].casefold() and word not in plan["workPlan"].casefold():
            continue
        rows[plan["id"]] = dict(plan, taskCount=0, executedCount=0)
    retained = withdrawal_check(db, sid)
    for key, raw in db.execute("SELECT id,data FROM tasks WHERE station=?", (sid,)):
        task = json.loads(raw)
        plan = rows.get(task["planId"])
        if plan is None or (month and assigned_day(task)[:7] != month):
            continue
        plan["taskCount"] += 1
        if retained(key, task):
            plan["withdrawnCount"] = plan.get("withdrawnCount", 0) + 1
        elif any(event["action"] == "submit" for event in task["history"]):
            plan["executedCount"] += 1
    for plan in rows.values():
        plan.update(dispatch_counts(plan["taskCount"], plan.get("withdrawnCount", 0)))
    return dict(stationId=sid, month=month, items=list(rows.values()))


def handle(db, method, sid, tail, query, role, body):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    if method != "GET":
        check(role == "operator", 403, "仅运行员可维护巡检配置")
        check(not query and isinstance(body, dict), 400, "写入参数无效")
    is_plan = tail[:1] == ["plans"]
    path = tail[1:] if is_plan else tail
    if not path:
        if method == "GET":
            return _plan_list(db, sid, query) if is_plan else _catalog(db, sid, query)
        if method == "POST":
            if is_plan:
                return _save_plan(db, sid, None, body, role)
            return _save_standard(db, sid, None, body, role)
        raise Problem(404, "资源不存在")
    action = path[1:]
    if not is_plan and method == "POST" and action == ["stop-references"]:
        return _stop_references(db, sid, path[0], body, role)
    removing = is_plan and method == "POST" and action == ["remove"]
    check(not action or action == ["history"] or removing
          or (is_plan and action in (["impact"], ["references"])), 404, "路径不存在")
    key = path[0]
    kind = "plan" if is_plan else "standard"
    if is_plan:
        # 原号查询也服务已派任务的原版本核对，须涵盖两个目录。
        plan = next((p for p in _plans(db, sid, removed=None) if p["id"] == key), None)
        check(plan, 404, "巡检方案不存在")
        if removing:
            return _remove_plan(db, sid, plan, body, role)
    if method == "PUT" and action == ["references"]:
        return _update_references(db, sid, plan, body, role)
    if method == "PUT" and not action:
        if is_plan:
            return _save_plan(db, sid, plan, body, role)
        return _save_standard(db, sid, key, body, role)
    check(method == "GET" and action != ["references"], 404, "资源不存在")
    if action == ["history"]:
        check(not query, 400, "版本历史不接受查询条件")
        if is_plan and not plan["version"]:
            return []
        return _versions(db, sid, kind, key, history=True)
    value = _filters(query, {"version"}).get("version")
    if value:
        check(re.fullmatch(r"[1-9][0-9]{0,9}", value), 400, "版本号无效")
    version = int(value) if value else None
    if action == ["impact"]:
        return _impact(db, sid, plan, version)
    if is_plan:
        return _detail(db, sid, plan, version)
    return _versions(db, sid, kind, key, version)
