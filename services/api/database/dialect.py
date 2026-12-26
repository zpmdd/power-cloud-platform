"""转换本项目使用的 SQL 子集，参数一律交给原生驱动绑定。"""
import re


# 只在原来明确按 rowid 排序的表保留写入顺序。内部列不出现在业务行中。
ORDERED = set("""
tasks trial_stations inspection_plan_names equipment_records safety_records assets_bindings
assets_register_imports permit_drill_steps defects_category_versions defects_records production_tasks
production_approval_requests assessments_records imagery_steps checklists_categories checklists_items
""".split())
# DM 组合唯一键中部分列为空仍会判重。用条件索引只检查有实际关联的行。
OPTIONAL_KEYS = {
    "equipment_records": ("station", "codeKey"), "aerial_history": ("stationId", "messageId"),
    "exchange_messages": ("stationId", "correctsId"), "imagery_cases": ("stationId", "defectId"),
    "production_approval_requests": ("stationId", "taskId"),
}
_LONG = set("""
data snapshot payload response receipt request history answers fields items itemResults profiles draft
detail tree before_nodes after_nodes departments manifest hidden_pages result content
""".split())
_WORDS = set("""
SELECT DISTINCT FROM WHERE AND OR NOT IS NULL IN AS ASC DESC GROUP BY HAVING ORDER LIMIT OFFSET
JOIN ON USING LEFT RIGHT INNER OUTER CROSS WITH UNION ALL EXISTS CASE WHEN THEN ELSE END BETWEEN LIKE
INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE INDEX UNIQUE PRIMARY KEY FOREIGN REFERENCES CASCADE
ALTER ADD COLUMN DEFAULT CHECK BIGINT DOUBLE PRECISION INTEGER LONGTEXT LONGBLOB BLOB CLOB VARCHAR CHAR
IDENTITY AUTO_INCREMENT REGEXP SAVEPOINT ROLLBACK TO RELEASE FOR TRUE FALSE
""".split())
_FUNCTIONS = set("regexp_like regexp_replace count max min sum coalesce instr lower upper trim length substr nullif abs round avg replace".split())
_TOKEN = re.compile(r"'(?:''|[^'])*'|:[a-zA-Z_]\w*|\?|[a-zA-Z_]\w*")


def bind(sql, params, mysql):
    """命名参数按实际出现顺序展开，保留重复引用和常量里的问号。"""
    quote = "`" if mysql else '"'
    positional = not isinstance(params, dict)
    args = []
    if mysql:
        sql = sql.replace("%", "%%")

    def convert(match):
        word = match[0]
        if word.startswith("'"):
            return word
        if word == "?" or word.startswith(":"):
            args.append(params[len(args)] if positional else params[word[1:]])
            return "%s" if mysql else "?"
        if word.upper() in _WORDS or (word.lower() in _FUNCTIONS and sql[match.end():].lstrip().startswith("(")):
            return word
        if word.lower() == "rowid":
            word = "pc_order"
        return quote + word + quote

    query = _TOKEN.sub(convert, sql)
    if positional and len(args) != len(params):
        raise ValueError("SQL 参数个数不符")
    return query, tuple(int(a) if isinstance(a, bool) else a for a in args)


def column_type(name, mysql):
    if name in _LONG:
        return "LONGTEXT" if mysql else "CLOB"
    if name in ("reason", "description", "note", "location", "title", "assessment", "expectedValue"):
        length = 2000
    elif name in ("stationId", "station", "kind"):
        length = 64
    elif name in ("normalized", "code_key", "codeKey"):
        length = 384
    else:
        length = 224
    return f"VARCHAR({length})" if mysql else f"VARCHAR({length} CHAR)"


def create_table(sql, mysql):
    sql = re.sub(r"\s+", " ", sql.strip()).replace(" IF NOT EXISTS", "").replace(" WITHOUT ROWID", "")
    table = re.match(r"CREATE TABLE (\w+)", sql)[1]
    sql = sql.replace(" COLLATE NOCASE", "").replace("typeof(kwh)='integer' AND ", "")
    sql = sql.replace("actor_id NOT GLOB '*[^0-9a-f]*'", "actor_id REGEXP '^[0-9a-f]{32}$'" if mysql
                      else "REGEXP_LIKE(actor_id,'^[0-9a-f]{32}$')")
    sql = re.sub(r"(\w+) TEXT\b", lambda m: m[1] + " " + column_type(m[1], mysql), sql)
    sql = re.sub(r"\bINTEGER\b", "BIGINT", sql)
    sql = re.sub(r"\bREAL\b", "DOUBLE PRECISION", sql)
    if mysql:
        sql = re.sub(r"\bBLOB\b", "LONGBLOB", sql)
    else:
        sql = re.sub(r"NOT NULL DEFAULT ('[^']*'|[0-9]+)", r"DEFAULT \1 NOT NULL", sql)
    identity = "AUTO_INCREMENT" if mysql else "IDENTITY(1,1)"
    sql = sql.replace("PRIMARY KEY AUTOINCREMENT", identity + " PRIMARY KEY")
    if not mysql and table in OPTIONAL_KEYS:
        a, b = OPTIONAL_KEYS[table]
        sql = re.sub(rf", UNIQUE\({a}, *{b}\)", "", sql)
    if table in ORDERED:
        sql = sql[:-1] + f", pc_order BIGINT {identity} UNIQUE)"
    # MySQL 忽略列内 REFERENCES，两种服务统一改为表级约束。
    inline = re.search(r"(\w+) VARCHAR\([^)]+\) [^,]*? (REFERENCES \w+\(\w+\)(?: ON DELETE CASCADE)?)", sql)
    if inline:
        sql = sql[:inline.start(2)] + sql[inline.end(2):-1] + f", FOREIGN KEY({inline[1]}) {inline[2]})"
    if table == "checklists_project_months":
        # 项目月登记先于报告写入。提交前在同一事务核对双向引用。
        sql = sql.split(", FOREIGN KEY")[0] + ")"
    sql = bind(sql, (), mysql)[0]
    if mysql:
        sql += " ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_bin"
    return sql


def create_index(sql, mysql):
    sql = " ".join(sql.split()).replace(" IF NOT EXISTS", "")
    if "terminals_code_lookup" in sql:
        # 新库只接受已规范化的终端编号，服务写入前已统一转大写。
        return ('CREATE UNIQUE INDEX terminals_code_lookup ON terminals_records ((UPPER(TRIM(code))))'
                if mysql else 'CREATE UNIQUE INDEX "terminals_code_lookup" ON "terminals_records" (UPPER(TRIM("code")))')
    if " WHERE " in sql:
        sql, cond = sql.split(" WHERE ")
        if " UNIQUE " in sql:
            keys = sql[sql.index("(")+1:-1].split(",")
            # 所有不参与唯一性检查的旧版本均映射为 NULL。
            sql = sql[:sql.index("(")+1] + ",".join(
                f"(CASE WHEN {cond} THEN {key.strip()} END)" for key in keys) + ")"
    return bind(sql, (), mysql)[0]


def statement(sql):
    # 旧终端档案允许多种首尾空白，普通 TRIM 只能去掉空格。
    spaces = "\t\n\v\f\r \u00a0\u3000"
    sql = re.sub(r"trim\(([\w.]+), char\(9,10,11,12,13,32,160,12288\)\)",
                 lambda m: f"regexp_replace({m[1]}, '^[{spaces}]+|[{spaces}]+$', '')", sql)
    sql = sql.replace("typeof(d.version)='integer'", "d.version IS NOT NULL")
    sql = sql.replace("typeof(content)='blob'", "content IS NOT NULL")
    return sql.replace("instr(planName,?) OR instr(title,?)", "instr(planName,?)>0 OR instr(title,?)>0")


def department_trigger(mysql):
    if mysql:
        return """CREATE TRIGGER organization_department_version BEFORE UPDATE ON organization_state
            FOR EACH ROW BEGIN
            IF EXISTS(SELECT 1 FROM organization_departments WHERE station=OLD.station AND version<>NEW.version)
            THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='department version'; END IF; END"""
    return """CREATE TRIGGER "organization_department_version" BEFORE UPDATE ON "organization_state"
        FOR EACH ROW DECLARE n INT; BEGIN
        SELECT COUNT(*) INTO n FROM "organization_departments"
        WHERE "station"=:OLD."station" AND "version"<>:NEW."version";
        IF n>0 THEN RAISE_APPLICATION_ERROR(-20001,'department version'); END IF; END;"""


def foreign_check(sql):
    if sql == "PRAGMA foreign_key_check(imagery_files)":
        return """SELECT 1 FROM imagery_files a WHERE NOT EXISTS (SELECT 1 FROM imagery_steps b
            WHERE b.stationId=a.stationId AND b.caseId=a.caseId AND a.version=b.version)"""
    if sql == "PRAGMA foreign_key_check(imagery_steps)":
        return """SELECT 1 FROM imagery_steps a WHERE NOT EXISTS (SELECT 1 FROM imagery_cases b
            WHERE b.stationId=a.stationId AND b.id=a.caseId)"""
    raise ValueError("未适配的外键核对")
