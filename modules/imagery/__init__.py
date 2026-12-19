"""本站手工影像判读。仅已复核的异常比对会生成一张关联的虚构缺陷工单。"""
import json
import sqlite3
from uuid import uuid4

from domain import Problem, check, devices, now, report_snapshot, station_allowed, verify_version
from modules import aerial, defects
from . import records, rules
from .records import check_restore, initialize

NOTICE = "本机虚构演练。仅上传虚构图片，复核确认异常会在本站缺陷管理中生成一张演练工单。"


def _view(item, role, actor):
    return dict(item, allowedActions=rules.allowed(item["status"], item["history"], role, actor))


def _get(db, sid, tail, role, actor):
    if len(tail) == 2 and tail[1] == "evidence":
        # 从工单回看，仅返回这张已复核影像单与它实际引用的任务和设备。
        tasks = aerial.completed_tasks(db, sid)
        row = records.read(db, sid, tail[0], tasks=tasks)
        check(row["status"] == "approved" and row["defectId"], 404, "该影像没有关联缺陷工单")
        references = {step["taskId"] for step in row["history"] if step["action"] in rules.CAPTURES}
        return dict(stationId=sid, simulation=True, notice=NOTICE, items=[_view(row, role, actor)],
                    tasks=[t for t in tasks if t["id"] in references], categories=[],
                    devices=[dict(id=d["id"], name=d["name"], type=d["type"])
                             for d in devices(sid) if d["id"] == row["deviceId"]])
    if tail:
        check(len(tail) == 1 or len(tail) == 3 and tail[1] == "photos", 404, "影像路径不存在")
        row = records.read(db, sid, tail[0])
        return _view(row, role, actor) if len(tail) == 1 else records.original(db, row, tail[2])
    tasks = aerial.completed_tasks(db, sid)
    items = records.read(db, sid, tasks=tasks)
    return dict(stationId=sid, simulation=True, notice=NOTICE, tasks=tasks,
                devices=[dict(id=d["id"], name=d["name"], type=d["type"]) for d in devices(sid)],
                categories=[dict(id=c["id"], deviceType=c["deviceType"], name=c["name"], version=c["version"])
                            for c in defects.categories.current(db, sid) if c["enabled"]],
                items=[_view(row, role, actor) for row in items])


def _category(db, sid, device, fields):
    current = defects.categories.get(db, sid, fields["categoryId"])
    check(current["enabled"] and current["version"] == fields["categoryVersion"], 409,
          "缺陷类别已变化，请重新核对。待复核记录可退回更正")
    check(current["deviceType"] == device["type"], 400, "缺陷类别与设备类型不符")
    return current["name"]


def _capture(db, sid, item, fields):
    check(item["deviceId"] == fields["deviceId"], 409, "两批影像必须对应同一设备")
    task = next((t for t in aerial.completed_tasks(db, sid) if t["id"] == fields["taskId"]), None)
    check(task, 404, "请选择本站已完成的航巡任务")
    check(rules.includes_device(task, item["deviceId"]), 409, "此设备不在该航巡任务登记时的设备清单内")
    digests = {s[kind]["sha256"] for s in item["history"] if s["action"] in rules.CAPTURES
               for kind in rules.CHANNELS}
    for kind in rules.CHANNELS:
        digest = fields[kind]["sha256"]
        check(digest not in digests, 409, "本单已使用相同图像，请分别选取对应的虚构样例")
        digests.add(digest)


def _save(db, item, step, fields, files):
    sid, key, version = item["stationId"], item["id"], item["version"]
    head = dict(item, snapshot=report_snapshot(item))
    if version == 1:
        saved = db.execute("""
            INSERT INTO imagery_cases(stationId,id,taskId,deviceId,status,version,defectId,snapshot)
            VALUES(:stationId,:id,:taskId,:deviceId,:status,:version,:defectId,:snapshot)""", head)
    else:
        saved = db.execute("""
            UPDATE imagery_cases SET version=:version,status=:status,defectId=:defectId,snapshot=:snapshot
            WHERE stationId=:stationId AND id=:id AND version=:version-1""", head)
    records.require(saved.rowcount == 1)
    saved = db.execute("""
        INSERT INTO imagery_steps(stationId,caseId,version,requestId,action,at,role,actorId,fields)
        VALUES(:stationId,:caseId,:version,:requestId,:action,:at,:role,:actorId,:fields)
    """, dict(step, stationId=sid, caseId=key, fields=json.dumps(fields, ensure_ascii=False, sort_keys=True)))
    records.require(saved.rowcount == 1)
    for kind, content in files.items():
        saved = db.execute("""
            INSERT INTO imagery_files(stationId,caseId,version,kind,id,content) VALUES(?,?,?,?,?,?)
        """, (sid, key, version, kind, fields[kind]["id"], content))
        records.require(saved.rowcount == 1)


def _change(db, sid, tail, role, actor, body):
    action, fields, files = rules.parse(tail, body)
    number = body["requestId"]
    check(rules.STEPS[action][1] == role, 403, "当前角色不能执行该影像步骤")
    previous = db.execute("SELECT caseId,version FROM imagery_steps WHERE stationId=? AND requestId=?",
                          (sid, number)).fetchone()
    if previous:
        key, version = previous
        row = records.read(db, sid, key, full=True)
        step = row["history"][version - 1]
        check(step["actorId"] == actor and step["role"] == role, 403, "不能重用他人的请求")
        check((not tail or key == tail[0]) and body.get("version", 0) == version - 1
              and rules.same_submission(step, action, fields), 409, "请求号已用于其他影像或判读")
        return row

    if not tail:
        item = dict(id=uuid4().hex, stationId=sid, simulation=True, deviceId=fields["deviceId"],
                    taskId=fields["taskId"], status=None, version=0, defectId=None, history=[])
    else:
        item = records.read(db, sid, tail[0], full=True)
        verify_version(body, item["version"])
    history = item["history"]
    check(rules.separate(history, role, actor), 403, "请保持身份模式一致，判读与复核须由不同身份完成")
    states, _, status = rules.STEPS[action]
    check(item["status"] in states, 409, "当前状态不允许此步骤，请重新核对")
    device = next((d for d in devices(sid) if d["id"] == item["deviceId"]), None)
    check(device, 404, "本站无此设备")
    at = now()
    check(not history or at >= history[-1]["at"], 409, "服务时间早于上次判读，请核对")
    if action in rules.CAPTURES:
        _capture(db, sid, item, fields)
    if "categoryId" in fields:
        fields["categoryName"] = _category(db, sid, device, fields)
    if action == "approve" and history[-1]["finding"] == "abnormal":
        _category(db, sid, device, history[-1])
        draft = rules.defect_fields(item["id"], history)
        item["defectId"] = defects.report_reviewed_survey(db, sid, draft, role, at)
    item.update(status=status, version=item["version"] + 1)
    step = dict(fields, action=action, role=role, actorId=actor, requestId=number, at=at, version=item["version"])
    history.append(step)
    _save(db, item, step, fields, files)
    return records.read(db, sid, item["id"], full=True)


def handle(db, method, sid, tail, query, role, body, *, actor_id=None):
    check(station_allowed(db, role, sid), 403, "无该站权限")
    check(actor_id is None or rules.valid_id(actor_id), 403, "当前身份无效")
    check(not query, 400, "影像判读不接受查询参数")
    if method == "GET":
        return _get(db, sid, tail, role, actor_id)
    check(role != "manager", 403, "管理者只能查阅")
    check(method == "POST", 405, "仅支持查询或提交影像判读")
    check(not tail or len(tail) == 2 and tail[1] in ("recapture", "actions"), 404, "影像路径不存在")
    check(isinstance(body, dict), 400, "请核对影像判读字段")
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    db.execute("SAVEPOINT imagery_write")
    try:
        return _view(_change(db, sid, tail, role, actor_id, body), role, actor_id)
    except Exception as exc:
        db.execute("ROLLBACK TO imagery_write")
        if isinstance(exc, sqlite3.IntegrityError):
            raise Problem(409, "同任务设备已有影像或记录发生变化，请刷新核对") from None
        raise
    finally:
        db.execute("RELEASE imagery_write")
