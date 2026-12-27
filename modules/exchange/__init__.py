"""只在站内业务库演练虚构采集、订阅、投递与告警恢复。"""

from uuid import uuid4

from database import IntegrityError
from domain import Problem, check, devices, now, station_allowed, verify_version

from modules.defects import withdrawals

from . import records, snapshots
from .records import check_restore, initialize

_REQUIRED = {"source", "messageNo", "deviceId", "date", "dailyVersion", "kwh"}
_OPTIONAL = {"defectId", "taskId", "correctsId"}
_COLLECTIONS = ("messages", "subscriptions", "publications", "inbox", "alerts")


def _alerts(messages, publications):
    def alert(kind, item, start, reason, recovery):
        return dict(kind=kind, subjectId=item["id"], stationId=item["stationId"],
                    status="recovered" if recovery else "open", at=start, reason=reason,
                    recoveredAt=recovery["at"] if recovery else None,
                    recoveryId=recovery["id"] if recovery else None)

    corrected = {m["correctsId"]: m for m in messages if m["correctsId"]}
    result = [alert("message", m, m["at"], m["reason"], corrected.get(m["id"]))
              for m in messages if m["status"] == "rejected"]
    for item in publications:
        first = item["history"][0]
        if first["status"] == "failed":
            recovery = item if item["status"] == "delivered" else None
            result.append(alert("publication", item, first["at"], first["reason"], recovery))
    # 逆序扫描，记住每个来源和类别紧接其后的第一条及时回执。
    timely = {}
    timed = (m for m in messages if m.get("sequence") and m["status"] == "accepted")
    for item in sorted(timed, key=lambda m: m["sequence"], reverse=True):
        key = (item["source"], item["kind"])
        if item["delayed"]:
            reason = f"超过虚构演练延迟阈值 {snapshots.THRESHOLD} 秒"
            result.append(alert("delay", item, item["at"], reason, timely.get(key)))
        else:
            timely[key] = item
    return sorted(result, key=lambda a: a["at"], reverse=True)


def _get(db, sid, tail, state, role):
    messages, subscriptions, publications = (
        sorted(rows.values(), key=lambda r: r["at"], reverse=True) for rows in state)
    extended = tail[:1] == ["overview"]
    if extended:
        tail = tail[1:]
        messages = [m if "kind" in m else dict(m, kind="energy", occurredAt=None, receivedAt=m["at"],
                                                 delaySeconds=None, delayed=None, sequence=None) for m in messages]
        messages.sort(key=lambda m: (m["at"], m["sequence"] or 0), reverse=True)
    else:
        # 旧端只懂无发生时间的电量，且会用消息逐条核对入箱和告警。
        messages = [m for m in messages if "kind" not in m]
        visible = {m["id"] for m in messages}
        publications = [p for p in publications if p["messageId"] in visible]
    result = dict(messages=messages, subscriptions=subscriptions, publications=publications,
                  inbox=[p for p in publications if p["status"] == "delivered"],
                  alerts=_alerts(messages, publications))
    if tail:
        return result[tail[0]]
    if extended:
        result.update(delayThresholdSeconds=snapshots.THRESHOLD, serverTime=now(),
                      candidates=snapshots.candidates(db, sid))
        refs = snapshots.withdrawn_task_refs(db, sid, role, messages, result["candidates"])
        if refs:
            result["withdrawnTaskRefs"] = refs
    options = result["candidates"] if extended else snapshots.candidates(db, sid, "inspection")
    defects = []
    if "defects_records" in db.tables():
        defects = [dict(id=key, deviceId=device) for key, device in db.execute(
            f"SELECT d.id,d.deviceId FROM defects_records d WHERE d.stationId=? AND {withdrawals.ACTIVE} ORDER BY d.id",
            (sid,))]
    return dict(result, stationId=sid, simulation=True, maxRetries=records.MAX_RETRIES,
                sources=list(records.SOURCES), subscribers=list(records.SUBSCRIBERS),
                devices=[dict(id=d["id"], name=d["name"]) for d in devices(sid)],
                days=[dict(date=day, version=version, kwh=value) for day, version, value in db.execute(
                    "SELECT day,version,kwh FROM daily WHERE station=? ORDER BY day DESC", (sid,))],
                defects=defects, tasks=[dict(id=row["recordId"]) for row in options if row["kind"] == "inspection"])


def _id(prefix):
    return prefix + "-" + uuid4().hex


def _parse(body, stamp):
    kind = body.get("kind", "energy")
    typed = kind in snapshots.KINDS
    check(typed or kind == "energy", 400, "请选择有效的推送类别")
    timed = "kind" in body or "occurredAt" in body
    delay = snapshots.elapsed(body.get("occurredAt"), stamp["at"]) if timed else None
    if typed:
        fields = {"source", "messageNo", "kind", "recordId", "recordVersion", "value", "occurredAt"}
        check(fields <= body.keys() <= fields | {"correctsId"}, 400, "请核对业务推送字段")
        check(type(body["recordVersion"]) is int and body["recordVersion"] > 0, 400, "请核对业务版本")
        links = dict(recordId=body["recordId"], recordVersion=body["recordVersion"])
    else:
        check(_REQUIRED <= body.keys() <= _REQUIRED | _OPTIONAL | {"kind", "occurredAt"}, 400, "请核对采集字段")
        check(records.valid_date(body["date"]) and type(body["dailyVersion"]) is int and body["dailyVersion"] > 0,
              400, "请核对日报日期及版本")
        links = dict(deviceId=body["deviceId"], date=body["date"], dailyVersion=body["dailyVersion"],
                     defectId=body.get("defectId"), taskId=body.get("taskId"))
    check(body["source"] in records.SOURCES and records.valid_no(body["messageNo"]), 400, "来源或消息号无效")
    for key in ("deviceId", "defectId", "taskId", "correctsId", "recordId"):
        value = body.get(key)
        if key != ("recordId" if typed else "deviceId") and value is None:
            continue
        check(isinstance(value, str) and 0 < len(value) <= 80 and value.isascii() and value.isprintable(),
              400, "请核对关联编号")
    if timed:
        links.update(kind=kind, occurredAt=body["occurredAt"])
    links.update(source=body["source"], messageNo=body["messageNo"], correctsId=body.get("correctsId"))
    return links, body["value" if typed else "kwh"], delay


def _receive(db, sid, body, stamp, messages):
    fields, value, delay = _parse(body, stamp)
    try:
        fingerprint = records.digest(value)
    except (ValueError, TypeError, RecursionError):
        raise Problem(400, "推送值格式无效") from None
    prior = db.execute("""
        SELECT id,readingHash FROM exchange_messages WHERE stationId=? AND source=? AND messageNo=?
    """, (sid, fields["source"], fields["messageNo"])).fetchone()
    if prior:
        old = messages[prior[0]]
        check(prior[1] == fingerprint and old.get("kind") == fields.get("kind")
              and all(old[k] == v for k, v in fields.items()), 409, "该来源的消息号已用于其他内容")
        return dict(old, replayed=True)

    # 已有消息按原号回读。只有新关联需要锁定原单，且必须在锁内再核业务版本或所属设备。
    if fields.get("kind") == "defect":
        current = withdrawals.lock_active(db, sid, fields["recordId"])
        check(current == fields["recordVersion"], 409, "推送记录版本已变更，请刷新")
    elif fields.get("defectId") is not None:
        withdrawals.lock_active(db, sid, fields["defectId"])
    expected = None
    if fields.get("kind") in snapshots.KINDS:
        expected = snapshots.expected(db, sid, fields["kind"], fields["recordId"], fields["recordVersion"])
        accepted = value == expected
        reading = snapshots.NO_DAY
        reason = snapshots.MISMATCH
    else:
        records.check_links(db, sid, fields)
        values = records.day_values(db, sid, fields["date"])
        check(fields["dailyVersion"] == max(values), 409, "日报版本已变更，请刷新")
        accepted = records.valid_reading(value)
        reading = dict(deviceId=fields["deviceId"], date=fields["date"], dailyVersion=fields["dailyVersion"],
                       dailyKwh=values[fields["dailyVersion"]], kwh=value if accepted else None,
                       defectId=fields["defectId"], taskId=fields["taskId"])
        reason = records.BAD_READING
    target = fields["correctsId"]
    if target is not None:
        old = messages.get(target)
        check(old and records.same_sample(old, fields), 404, "没有匹配该来源和业务记录的拒收消息")
        check(old["status"] == "rejected" and not any(m["correctsId"] == target for m in messages.values()),
              409, "仅可纠正尚未恢复的拒收消息")
        check(accepted, 400, reason)
        records.require(stamp["at"] >= old["at"])
    item = dict(reading, **stamp, stationId=sid, id=_id("m"), version=1, source=fields["source"],
                messageNo=fields["messageNo"], correctsId=target, status="accepted" if accepted else "rejected")
    event = None
    if delay is not None:
        last = max(messages.values(), key=lambda m: m.get("sequence", 0), default={})
        records.require("sequence" not in last or last["at"] <= stamp["at"])
        event = dict(stationId=sid, messageId=item["id"], sequence=last.get("sequence", 0) + 1,
                     kind=fields["kind"], recordId=fields.get("recordId"), recordVersion=fields.get("recordVersion"),
                     expectedValue=expected, occurredAt=fields["occurredAt"], delaySeconds=delay)
    records.append(db, "messages", dict(item, readingHash=fingerprint), event)
    if event:
        saved = db.execute("""
            INSERT INTO exchange_events(stationId,messageId,sequence,kind,recordId,recordVersion,
                                        expectedValue,occurredAt,delaySeconds)
            VALUES(:stationId,:messageId,:sequence,:kind,:recordId,:recordVersion,
                   :expectedValue,:occurredAt,:delaySeconds)
        """, event)
        records.require(saved.rowcount == 1)
    return dict(snapshots.message(item, event), reason=None if accepted else reason, replayed=False)


def _subscribe(db, sid, body, stamp, subscriptions):
    check(body.keys() == {"source", "subscriber"} and body["source"] in records.SOURCES
          and body["subscriber"] in records.SUBSCRIBERS, 400, "请选择演练来源和本地收件箱")
    for sub in subscriptions.values():
        if sub["source"] == body["source"] and sub["subscriber"] == body["subscriber"]:
            return dict(sub, replayed=True)
    item = dict(stamp, stationId=sid, id=_id("s"), version=1, source=body["source"], subscriber=body["subscriber"])
    records.append(db, "subscriptions", item)
    return dict(item, replayed=False)


def _publish(db, sid, body, stamp, state, retry_id=None):
    messages, subscriptions, publications = state
    check(type(body.get("simulateFailure")) is bool, 400, "请选择是否模拟投递失败")
    status = "failed" if body["simulateFailure"] else "delivered"
    if retry_id is None:
        check(body.keys() == {"messageId", "subscriptionId", "simulateFailure"}
              and isinstance(body["messageId"], str) and isinstance(body["subscriptionId"], str),
              400, "请指定一条消息和一个订阅")
        message = messages.get(body["messageId"])
        sub = subscriptions.get(body["subscriptionId"])
        check(message and sub, 404, "本站消息或订阅不存在")
        check(message["status"] == "accepted", 409, "拒收消息不能发布")
        check(message["source"] == sub["source"], 409, "消息与订阅来源不一致")
        for old in publications.values():
            if old["messageId"] == message["id"] and old["subscriptionId"] == sub["id"]:
                check(old["history"][0]["status"] == status, 409, "已发布，请按当前版本重试")
                return dict(old, replayed=True)
        records.require(stamp["at"] >= max(message["at"], sub["at"]))
        key, version, history = _id("p"), 1, []
        saved = db.execute("""
            INSERT INTO exchange_publications(stationId,id,messageId,subscriptionId,version,status)
            VALUES(?,?,?,?,?,?)
        """, (sid, key, message["id"], sub["id"], version, status))
        records.require(saved.rowcount == 1)
    else:
        check(body.keys() == {"version", "simulateFailure"}, 400, "请核对重试字段")
        old = publications.get(retry_id)
        check(old, 404, "本站发布记录不存在")
        verify_version(body, old["version"])
        check(old["status"] == "failed", 409, "已送达，请查看本地收件箱")
        check(old["retriesLeft"] > 0, 409, "人工重试次数已用完")
        records.require(stamp["at"] >= old["at"])
        key, version, history = retry_id, old["version"] + 1, old["history"]
        message, sub = messages[old["messageId"]], subscriptions[old["subscriptionId"]]
        changed = db.execute("""
            UPDATE exchange_publications SET version=?,status=?
            WHERE stationId=? AND id=? AND version=? AND status='failed'
        """, (version, status, sid, key, old["version"]))
        check(changed.rowcount == 1, 409, "发布记录已变更，请刷新")
    attempt = dict(stamp, version=version, status=status)
    records.append(db, "attempts", dict(attempt, stationId=sid, publicationId=key), [message["id"], sub["id"]])
    history.append(dict(attempt, reason=records.FAILED if status == "failed" else None))
    item = dict(stationId=sid, id=key, messageId=message["id"], subscriptionId=sub["id"],
                version=version, status=status)
    return dict(records.publication(item, history), replayed=False)


def handle(db, method, sid, tail, query, role, body, *, actor_id=None):
    check(isinstance(role, str) and isinstance(sid, str) and station_allowed(db, role, sid), 403, "无该站权限")
    check(not query, 400, "本地交换不接受查询条件")
    collection = len(tail) == 1 and tail[0] in _COLLECTIONS
    retry = len(tail) == 3 and tail[0] == "publications" and tail[2] == "retry"
    overview = tail[:1] == ["overview"] and (len(tail) == 1 or len(tail) == 2 and tail[1] in _COLLECTIONS)
    check(not tail or collection or retry or overview, 404, "本地交换路径不存在")
    if method == "GET":
        check(not retry, 405, "请使用 POST 重试")
        return _get(db, sid, tail, records.read(db, sid), role)
    check(role == "operator" and records.valid_actor(actor_id), 403, "仅本站运行员可操作本地交换")
    check(method == "POST" and (retry or collection and tail[0] in ("messages", "subscriptions", "publications")),
          405, "不支持此交换操作")
    check(isinstance(body, dict), 400, "请核对请求字段")
    if tail[0] == "messages" and not db.in_transaction:
        db.begin_write()
    state = records.read(db, sid)
    stamp = dict(role=role, actorId=actor_id, at=now())
    try:
        if tail[0] == "messages":
            return _receive(db, sid, body, stamp, state[0])
        if tail[0] == "subscriptions":
            return _subscribe(db, sid, body, stamp, state[1])
        return _publish(db, sid, body, stamp, state, tail[1] if retry else None)
    except IntegrityError:
        raise Problem(409, "本地交换记录已变化，请刷新核对") from None
