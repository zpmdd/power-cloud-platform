"""培训终止凭据独立于原工作进度、签到和评估。只读取已保存的事实。"""
import json
import re
from datetime import datetime

from domain import check
from modules.evidence.images import MAX_BYTES, valid_name


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS training_terminations (
        stationId TEXT NOT NULL, recordId TEXT NOT NULL, beforeVersion INTEGER NOT NULL,
        version INTEGER NOT NULL, role TEXT NOT NULL, at TEXT NOT NULL, reason TEXT NOT NULL,
        snapshot TEXT NOT NULL, PRIMARY KEY(stationId,recordId,version), UNIQUE(stationId,recordId),
        FOREIGN KEY(stationId,recordId) REFERENCES training_records(stationId,id))""")


def describe(item):
    version = item.pop("terminationVersion", None)
    event = dict(stationId=item["stationId"], recordId=item["id"], version=version,
                 beforeVersion=item.pop("beforeVersion", None), at=item.pop("terminatedAt", None),
                 role=item.pop("terminationRole", None), reason=item.pop("terminationReason", None))
    item.update(terminated=version is not None, termination=event if version is not None else None)


def require_open(item):
    check(not item.get("terminated"), 409, "培训已终止，请按原号查看记录和原件")


def _timestamp(value):
    try:
        return datetime.fromisoformat(value).utcoffset() is not None
    except (TypeError, ValueError):
        return False


def matches(source, actions):
    """按原号核对各版操作和已存原件。进度仅在首次登记或改变时留痕。"""
    version = source["version"]
    history = source["workHistory"]
    if (not source["stationId"].strip() or not source["id"].strip() or not _timestamp(source["updatedAt"])
            or source["workStatus"] != "processing" or len(history) != 1
            or type(version) is not int or version < 1 or len(actions) != version):
        return False
    step = history[0]
    if (step["workStatus"] != "processing" or step["role"] != "operator"
            or not 1 <= step["version"] <= version or not _timestamp(step["at"])
            or step["version"] == version and step["at"] != source["updatedAt"]):
        return False

    ids, batches = set(), {}
    for kind, types in (("photos", ("image/png", "image/jpeg")), ("pdfs", ("application/pdf",))):
        for ref in source[kind]:
            v, at = ref["version"], ref["uploadedAt"]
            if (not 2 <= v <= version or v == step["version"] or not _timestamp(at)
                    or v == version and at != source["updatedAt"]
                    or ref["id"] in ids or not re.fullmatch("[0-9a-f]{32}", ref["id"])
                    or ref["mime"] not in types or not valid_name(ref["name"]) or not 0 < ref["size"] <= MAX_BYTES
                    or not re.fullmatch("[0-9a-f]{64}", ref["sha256"])):
                return False
            ids.add(ref["id"])
            batch, stamp, count = batches.get(v, (kind, at, 0))
            if (batch != kind or stamp != at or ref["position"] != count + 1
                    or count >= (3 if kind == "photos" else 1)):
                return False
            batches[v] = (kind, at, count + 1)

    # 原有 PDF 操作记作修订，归属取自同站同号的 PDF 原件表。
    for index, (v, action) in enumerate(actions, 1):
        expected = "新增培训记录" if index == 1 else "修订培训记录"
        if index in batches and batches[index][0] == "photos":
            expected = "追加培训图片"
        if v != index or action != expected:
            return False
    return True


def original(source, event, raw):
    """只返回与当前场次、原件清单及终止前后版一致的原值，缺失时不补造。"""
    try:
        saved = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if (isinstance(saved, dict) and event["recordId"] == source["id"]
            and event["stationId"] == source["stationId"] and event["role"] == "operator"
            and event["reason"].strip() and event["at"] == source["updatedAt"] and _timestamp(event["at"])
            and event["version"] == source["version"] == event["beforeVersion"] + 1
            and _timestamp(saved.get("updatedAt")) and source["workStatus"] == "processing"
            and saved == dict(source, version=event["beforeVersion"], updatedAt=saved["updatedAt"])):
        return saved
    return None


def receipt(saved, source, at, reason):
    """原号重读时已核对当前资料与快照，再核对本次确认的原版、时间和原因。"""
    event = saved["termination"]
    check(event and event["at"] == at and event["reason"] == reason and event["snapshot"] == source,
          409, "培训终止凭据与原记录不一致，请重新核对")
    return dict(saved, terminationEligible=False)
