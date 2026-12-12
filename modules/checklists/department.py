"""按虚构项目部编号和年月登记月检，保留原报告及其签名内容。"""
from contextlib import contextmanager

from domain import check
from modules.sites import assigned_project, project_code


OCCUPIED = "本项目部该月已有月检，不能重复填报。"


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_project_months(
            projectId TEXT NOT NULL, month TEXT NOT NULL,
            stationId TEXT NOT NULL, reportId TEXT NOT NULL,
            PRIMARY KEY(projectId,month), UNIQUE(stationId,reportId),
            FOREIGN KEY(stationId,reportId) REFERENCES checklists_reports(stationId,id)
                DEFERRABLE INITIALLY DEFERRED)
    """)
    # 旧记录按固定归属回填，停用站仍在档案中。先验证全部原件，再补缺失的登记。
    expected = {}
    codes = {}
    for sid, month, report_id in db.execute("SELECT stationId,month,id FROM checklists_reports"):
        if sid not in codes:
            codes[sid] = project_code(db, sid)
        key = codes[sid], month
        check(key not in expected, 409, "历史月检存在同项目部同月重复记录，请核对原件后重试")
        expected[key] = (sid, report_id)
    for project, month, sid, report_id in db.execute(
            "SELECT projectId,month,stationId,reportId FROM checklists_project_months"):
        check(expected.pop((project, month), None) == (sid, report_id),
              409, "月检项目部登记与原件不符，请核对后重试")
    db.executemany("INSERT INTO checklists_project_months VALUES(?,?,?,?)",
                   ((*key, *record) for key, record in expected.items()))

    # 防止绕开项目月唯一键直接插入或挪动原件。续填仅改答案、状态、时间和版本。
    for suffix, event in (("insert", "INSERT"), ("update", "UPDATE OF stationId,id,month")):
        db.execute(f"""
            CREATE TRIGGER IF NOT EXISTS checklists_project_month_{suffix}
            BEFORE {event} ON checklists_reports
            WHEN NOT EXISTS (SELECT 1 FROM checklists_project_months
                             WHERE stationId=NEW.stationId AND reportId=NEW.id AND month=NEW.month)
            BEGIN SELECT RAISE(ABORT,'请先登记月检项目部和月份'); END
        """)


def occupied(db, sid, month):
    return db.execute("SELECT 1 FROM checklists_project_months WHERE projectId=? AND month=?",
                      (project_code(db, sid), month)).fetchone() is not None


def availability(db, sid, month):
    return dict(stationId=sid, month=month, projectId=project_code(db, sid),
                project=assigned_project(db, sid), occupied=occupied(db, sid, month))


@contextmanager
def reserve(db, sid, month, report_id):
    # HTTP 入口已持有写事务。独立模块调用也保留外层事务的提交和回滚权。
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    db.execute("SAVEPOINT checklists_create")
    try:
        row = db.execute("""
            INSERT INTO checklists_project_months VALUES(?,?,?,?)
            ON CONFLICT(projectId,month) DO NOTHING
        """, (project_code(db, sid), month, sid, report_id))
        check(row.rowcount == 1, 409, OCCUPIED)
        yield
    except Exception:
        db.execute("ROLLBACK TO checklists_create")
        raise
    finally:
        db.execute("RELEASE checklists_create")
