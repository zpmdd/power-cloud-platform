"""虚构航巡的人工判读规则。新写入和恢复重放使用同一组约束。"""
import re
from hashlib import sha256
from uuid import uuid4

from domain import check
from modules.evidence import images

CHANNELS = ("visible", "thermal")
CAPTURES = ("capture", "recapture")
STEPS = {
    # 允许的原状态，操作角色，下一状态
    "capture": ((None,), "operator", "pending"),
    "interpret": (("pending",), "operator", "interpreted"),
    "recapture": (("interpreted",), "operator", "paired"),
    "compare": (("paired", "returned"), "operator", "submitted"),
    "return": (("submitted",), "reviewer", "returned"),
    "approve": (("submitted",), "reviewer", "approved"),
}


def includes_device(task, device):
    """仅计划任务附有登记时的设备次序。手工任务保留原本站设备范围。"""
    return "deviceIds" not in task or device in task["deviceIds"]


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{32}", value)


def request_number(value):
    check(isinstance(value, str) and re.fullmatch("[A-Za-z0-9_-]{1,96}", value), 400, "请提供有效请求号")


def separate(history, role, actor):
    return all((step["actorId"] is None) == (actor is None) and
               (actor is None or step["actorId"] != actor or step["role"] == role) for step in history)


def allowed(status, history, role, actor):
    if not separate(history, role, actor):
        return []
    return [name for name, (states, who, _) in STEPS.items() if status in states and role == who]


def _text(value, limit=300):
    return isinstance(value, str) and value.isprintable() and 0 < len(value) <= limit and value == value.strip()


def validate(action, fields, *, stored=True):
    """服务端补充的图号、类别名也纳入快照核对。"""
    if action in CAPTURES:
        check(fields.keys() == {"deviceId", "taskId", *CHANNELS} and valid_id(fields["taskId"])
              and _text(fields["deviceId"], 80), 400, "请核对设备和航巡任务")
        for kind in CHANNELS:
            ref = fields[kind]
            check(isinstance(ref, dict) and ref.keys() == {"id", "name", "mime", "size", "sha256"}
                  and valid_id(ref["id"]) and _text(ref["name"], 100) and images.valid_name(ref["name"])
                  and ref["mime"] in images.TYPES.values() and type(ref["size"]) is int
                  and 0 < ref["size"] <= images.MAX_BYTES and isinstance(ref["sha256"], str)
                  and re.fullmatch(r"[0-9a-f]{64}", ref["sha256"]), 400, "影像信息无效")
        return
    check(_text(fields.get("note")), 400, "请填写 1 至 300 字虚构说明")
    expected = {"note"}
    if action in ("interpret", "compare"):
        expected.update(("x", "y", "finding"))
        check(all(type(fields.get(k)) is int and 0 <= fields[k] <= 1000 for k in ("x", "y")),
              400, "图内标注须为 0 至 1000 的整数")
        check(fields.get("finding") in ("clear", "abnormal"), 400, "请选择判读结论")
        if action == "compare" and fields["finding"] == "abnormal":
            expected.update(("categoryId", "categoryVersion"))
            check(_text(fields.get("categoryId"), 80) and type(fields.get("categoryVersion")) is int
                  and fields["categoryVersion"] > 0, 400, "请选择适用的缺陷类别")
            if stored:
                expected.add("categoryName")
                check(_text(fields.get("categoryName"), 100), 400, "请核对缺陷类别名称")
    check(fields.keys() == expected, 400, "请核对本步判读字段")


def parse(tail, body):
    request_number(body.get("requestId"))
    fields = body.copy()
    del fields["requestId"]
    if tail:
        version = fields.pop("version", None)
        check(type(version) is int and version > 0, 400, "请提供当前版本")
    if not tail or tail[1] == "recapture":
        action = "recapture" if tail else "capture"
        check(fields.keys() == {"deviceId", "taskId", *CHANNELS}, 400, "请选择设备、任务和两幅影像")
        files = {}
        for kind in CHANNELS:
            check(isinstance(fields[kind], dict), 400, "请提供影像")
            name, mime, data = images.decode(fields[kind])
            files[kind] = data
            fields[kind] = dict(id=uuid4().hex, name=name, mime=mime, size=len(data),
                                sha256=sha256(data).hexdigest())
        validate(action, fields)
        return action, fields, files
    action = fields.pop("action", None)
    check(isinstance(action, str) and action in STEPS and action not in CAPTURES,
          400, "请选择有效的判读或复核操作")
    check("categoryName" not in fields, 400, "请只提供类别编号及版本")
    if isinstance(fields.get("note"), str):
        fields["note"] = fields["note"].strip()
    validate(action, fields, stored=False)
    return action, fields, {}


def same_submission(step, action, fields):
    if action != step["action"]:
        return False
    if action in CAPTURES:
        # 图号由服务分配。重传核对原文件名、类型、长度及字节摘要。
        for kind in CHANNELS:
            fields[kind]["id"] = step[kind]["id"]
    return all(step.get(key) == value for key, value in fields.items())


def defect_fields(key, history):
    latest = history[-1]
    discovered = next(step["at"] for step in history if step.get("finding") == "abnormal")
    return dict(deviceId=history[0]["deviceId"], categoryId=latest["categoryId"],
                description="虚构航巡 · " + latest["note"], discoveredAt=discovered,
                location=f"虚构航巡 {key} · 图内 ({latest['x']}, {latest['y']})")
