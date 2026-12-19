"""缺陷原报损不改写。消缺补报与审核确认分别跟随各自的处理版本。"""
from domain import check


MISMATCH = "补报损失电量与工单处理记录不符"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS defects_loss_entries (
            stationId TEXT NOT NULL, defectId TEXT NOT NULL, version INTEGER NOT NULL,
            kwh INTEGER NOT NULL CHECK(typeof(kwh)='integer' AND kwh BETWEEN 0 AND 1000000000),
            PRIMARY KEY (stationId, defectId, version),
            FOREIGN KEY (stationId, defectId, version)
                REFERENCES defects_history(stationId, defectId, version))""")


def valid(value):
    return type(value) is int and 0 <= value <= 10**9


def prepare(db, item, body):
    action = body["action"]
    if action == "submit" and "proposedLostKwh" in body:
        amount = body["proposedLostKwh"]
        check(valid(amount), 400, "补报损失电量须为 0 至 1000000000 的整数 kWh")
        check(item["lostKwh"] is None, 409, "初报已有损失电量，不能覆盖")
        return amount
    if action != "archive":
        return None
    confirmed = body.get("confirmLostKwh")
    check("confirmLostKwh" not in body or valid(confirmed), 400, "确认损失电量无效")
    current = db.execute("""
        SELECT kwh FROM defects_loss_entries WHERE stationId=? AND defectId=? AND version=?""",
        (item["stationId"], item["id"], item["version"])).fetchone()
    check(confirmed == (current[0] if current else None), 409, "请刷新并核对本次提交的补报损失电量")
    return confirmed


# 列表、导出和月报均取报缺原值，或归档时明确确认的末次补报。待审及退回不采用。
JOINS = """
    LEFT JOIN defects_loss_entries proposal ON d.status='archived'
        AND proposal.stationId=d.stationId AND proposal.defectId=d.id AND proposal.version=d.version-1
    LEFT JOIN defects_loss_entries confirmation ON d.status='archived'
        AND confirmation.stationId=d.stationId AND confirmation.defectId=d.id AND confirmation.version=d.version"""


def reported(initial, proposed, confirmed):
    if proposed is None and confirmed is None:
        return initial
    check(initial is None and valid(confirmed) and proposed == confirmed, 409, MISMATCH)
    return confirmed


def verified_entries(db, owner=()):
    """详情和恢复共用，逐一核实补报当步、相邻的审核动作以及确认值。"""
    where = "WHERE e.stationId=? AND e.defectId=?" if owner else ""
    rows = db.execute("""
        SELECT d.lostKwh,d.status,d.version,e.version,e.kwh,h.action,h.role,h.status,
               n.action,n.role,n.status,p.kwh
        FROM defects_loss_entries e
        LEFT JOIN defects_records d ON d.stationId=e.stationId AND d.id=e.defectId
        LEFT JOIN defects_history h ON h.stationId=e.stationId AND h.defectId=e.defectId AND h.version=e.version
        LEFT JOIN defects_history n ON n.stationId=e.stationId AND n.defectId=e.defectId
            AND n.version=CASE h.action WHEN 'submit' THEN e.version+1 ELSE e.version-1 END
        LEFT JOIN defects_loss_entries p ON p.stationId=n.stationId AND p.defectId=n.defectId AND p.version=n.version
        """ + where, owner)
    for original, state, last, version, amount, action, role, status, adjacent, other_role, other_state, other in rows:
        check(original is None and valid(amount) and type(last) is int and type(version) is int
              and 1 < version <= last, 409, MISMATCH)
        step = (action, role, status)
        peer = (adjacent, other_role, other_state)
        if step == ("submit", "operator", "submitted"):
            if version == last:
                check(state == "submitted" and adjacent is None, 409, MISMATCH)
            elif adjacent == "return":
                check(peer == ("return", "reviewer", "returned") and other is None, 409, MISMATCH)
            else:
                check(peer == ("archive", "reviewer", "archived") and version+1 == last
                      and state == "archived" and other == amount, 409, MISMATCH)
            yield version, "proposedLostKwh", amount
        else:
            check(step == ("archive", "reviewer", "archived") and version == last and state == "archived"
                  and peer == ("submit", "operator", "submitted") and other == amount, 409, MISMATCH)
            yield version, "confirmedLostKwh", amount


def attach(db, item):
    events = {e["version"]: e for e in item["history"]}
    for version, field, amount in verified_entries(db, (item["stationId"], item["id"])):
        check(version in events, 409, MISMATCH)
        events[version][field] = amount


def check_restore(db):
    for _ in verified_entries(db):
        pass
