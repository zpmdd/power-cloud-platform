"""按虚构项目部编号和年月登记月检，保留原报告及其签名内容。"""
from contextlib import contextmanager

from domain import check
from modules.sites import assigned_project, project_code


OCCUPIED = "本项目部该月已有月检，不能重复填报。"


def initialize(db):
    # 先登记再保存原件，原生连接在提交前双向校验登记和报告。
    db.execute("""
        CREATE TABLE IF NOT EXISTS checklists_project_months(
            projectId TEXT NOT NULL, month TEXT NOT NULL,
            stationId TEXT NOT NULL, reportId TEXT NOT NULL,
            PRIMARY KEY(projectId,month), UNIQUE(stationId,reportId),
            FOREIGN KEY(stationId,reportId) REFERENCES checklists_reports(stationId,id))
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


def occupied(db, sid, month):
    return db.execute("SELECT 1 FROM checklists_project_months WHERE projectId=? AND month=?",
                      (project_code(db, sid), month)).fetchone() is not None


def availability(db, sid, month):
    return dict(stationId=sid, month=month, projectId=project_code(db, sid),
                project=assigned_project(db, sid), occupied=occupied(db, sid, month))


def registered_project(db, report):
    """仅凭同项目部的月份占用不能认定是本站这份原件。"""
    sid = report["stationId"]
    row = db.execute("""SELECT projectId FROM checklists_project_months
                        WHERE stationId=? AND reportId=? AND month=?""",
                     (sid, report["id"], report["month"])).fetchone()
    check(row and row["projectId"] == project_code(db, sid), 409, "请核对月检原件及项目部月份登记")
    return row["projectId"]


@contextmanager
def report_change(db):
    # HTTP 入口已持有写事务。独立模块调用也保留外层事务的提交和回滚权。
    if not db.in_transaction:
        db.begin_write()
    db.execute("SAVEPOINT checklists_report")
    try:
        yield
    except Exception:
        db.execute("ROLLBACK TO checklists_report")
        raise
    finally:
        db.execute("RELEASE checklists_report")


@contextmanager
def reserve(db, sid, month, report_id):
    with report_change(db):
        row = db.execute("""
            INSERT INTO checklists_project_months VALUES(?,?,?,?)
            ON CONFLICT(projectId,month) DO NOTHING
        """, (project_code(db, sid), month, sid, report_id))
        check(row.rowcount == 1, 409, OCCUPIED)
        yield
