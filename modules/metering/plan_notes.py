"""年度计划备注独立留版，不修改月计划及其依据。"""
from domain import check, now
from modules.sites import _text


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS metering_plan_notes(
            station TEXT NOT NULL, period TEXT NOT NULL, kind TEXT NOT NULL,
            version INTEGER NOT NULL, note TEXT, role TEXT NOT NULL, at TEXT NOT NULL,
            PRIMARY KEY(station, period, kind, version))
    """)


def _latest(db, sid, year, kind):
    row = db.execute("""
        SELECT version, note FROM metering_plan_notes
        WHERE station=? AND period=? AND kind=? ORDER BY version DESC LIMIT 1
    """, (sid, year, kind)).fetchone()
    return dict(row) if row else dict(version=0, note=None)


def read(db, sid, year):
    return {kind: _latest(db, sid, year, kind) for kind in ("generation", "export")}


def revision(current, body):
    check(body.keys() == {"note", "version"}, 400, "请仅提交年度备注和版本")
    version = body["version"]
    check(type(version) is int and version >= 0, 400, "请提供年度备注版本")
    check(version == current["version"], 409, "年度备注已变更，请刷新")
    note = body["note"]
    if note is not None:
        check(isinstance(note, str), 400, "年度备注须为文本")
        note = _text(note, "年度备注", 1000, multiline=True) if note.strip() else None
    check(current["note"] != note, 400, "年度备注未变化")
    return dict(version=version + 1, note=note)


def save(db, sid, year, kind, role, body):
    check(role == "operator", 403, "无年度备注录入权限")
    check(kind in ("generation", "export"), 400, "计划类型无效")
    query = ("SELECT 1 FROM plans WHERE station=? AND month BETWEEN ? AND ? LIMIT 1"
             if kind == "generation" else
             "SELECT 1 FROM metering_plans WHERE station=? AND period BETWEEN ? AND ? LIMIT 1")
    check(db.execute(query, (sid, year + "-01", year + "-12")).fetchone(), 409, "请先建立该年度的月计划")
    updated = revision(_latest(db, sid, year, kind), body)
    inserted = db.execute("""
        INSERT INTO metering_plan_notes(station, period, kind, version, note, role, at)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
    """, (sid, year, kind, updated["version"], updated["note"], role, now()))
    check(inserted.rowcount == 1, 409, "年度备注已变更，请刷新")
    return dict(stationId=sid, year=year, kind=kind, **updated)
