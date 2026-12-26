"""本机服务的原生 MySQL / DM 连接。SQLite 保留原连接及文件检查。"""
import re
import sqlite3
from contextlib import closing, contextmanager
from decimal import Decimal
from itertools import islice

from domain import Problem, check
from . import dialect
from .config import Database, connect, settings


class Row(tuple):
    def __new__(cls, values, names):
        row = super().__new__(cls, values)
        row.names = names
        return row

    def keys(self):
        return self.names

    def __getitem__(self, key):
        return super().__getitem__(self.names.index(key) if isinstance(key, str) else key)


def _value(value):
    if hasattr(value, "read"):
        value = value.read()
    if isinstance(value, (bytearray, memoryview)):
        return bytes(value)
    if isinstance(value, Decimal):
        return int(value) if value == int(value) else float(value)
    return value


class Cursor:
    def __init__(self, db):
        self.db = db
        self.description = None
        self.rowcount = 0
        self.lastrowid = None
        self.rows = iter(())

    def execute(self, sql, params=()):
        return self.db.run(self, sql.strip().rstrip(";"), params)

    def __iter__(self):
        return self.rows

    def fetchone(self):
        return next(self.rows, None)

    def fetchall(self):
        return list(self.rows)

    def fetchmany(self, size):
        return list(islice(self.rows, size))

    def read(self, cursor):
        self.lastrowid = getattr(cursor, "lastrowid", None)
        self.rowcount = cursor.rowcount
        if cursor.description:
            columns = [i for i, col in enumerate(cursor.description) if col[0] != "pc_order"]
            self.description = tuple(cursor.description[i] for i in columns)
            names = tuple(col[0] for col in self.description)
            # 达梦 LOB 定位器仅在游标有效期内可读。
            self.rows = iter([Row((_value(row[i]) for i in columns), names) for row in cursor.fetchall()])
        return self


class Connection:
    native = True

    def __init__(self, raw, config):
        self.raw = raw
        self._cursor = None
        self.config = config
        self.mysql = config.driver == "mysql"
        self.in_transaction = False
        self.total_changes = 0
        self._columns = {}
        self._monthly = False

    def cursor(self):
        return Cursor(self)

    def execute(self, sql, params=()):
        return self.cursor().execute(sql, params)

    def executemany(self, sql, rows):
        result = self.cursor()
        result.rowcount = sum(self.execute(sql, row).rowcount for row in rows)
        return result

    def executescript(self, sql):
        # 业务入口的脚本仅包含建表语句。
        for statement in sql.split(";"):
            if statement.strip():
                self.execute(statement)

    def _query(self, sql, args=(), result=None, *, ignore=False):
        result = result or self.cursor()
        try:
            # 每个请求独占连接，结果与 LOB 在返回前已取出。复用游标避免达梦反复设置模式。
            if self._cursor is None:
                self._cursor = self.raw.cursor()
            if args:
                self._cursor.execute(sql, args)
            else:
                self._cursor.execute(sql)
            return result.read(self._cursor)
        except Exception as exc:
            code = getattr(exc, "code", None) or (exc.args[0] if exc.args else None)
            if code == 1062 or (not self.mysql and re.search(r"(?<!\d)-6602(?!\d)", str(exc))):
                if ignore:
                    return result
                message = "duplicate_terminal_code" if "terminals_records" in sql else "记录已存在"
                raise sqlite3.IntegrityError(message) from None
            if code in (1451, 1452, 3819, 1644) or "IntegrityError" in type(exc).__name__:
                raise sqlite3.IntegrityError("数据约束不符") from None
            raise sqlite3.OperationalError("数据库操作失败") from None

    def _objects(self, kind):
        name = kind + "_NAME"
        if self.mysql:
            view = {"TABLE": "TABLES", "INDEX": "STATISTICS", "TRIGGER": "TRIGGERS"}[kind]
            schema = "TRIGGER_SCHEMA" if kind == "TRIGGER" else "TABLE_SCHEMA"
            return f"SELECT {name} FROM information_schema.{view} WHERE {schema}=DATABASE()"
        view = "INDEXES" if kind == "INDEX" else kind + "S"
        return f"SELECT {name} FROM ALL_{view} WHERE OWNER='{self.config.name}'"

    def tables(self):
        return {r[0] for r in self._query(self._objects("TABLE"))}

    def columns(self, table):
        if table not in self._columns:
            # 名称来自代码中的表定义或迁移白名单。
            query = dialect.bind(f"SELECT * FROM {table} WHERE 1=0", (), self.mysql)[0]
            self._columns[table] = tuple(col[0] for col in self._query(query).description)
        return self._columns[table]

    def _ddl(self, sql):
        obj = re.match(r"CREATE (?:UNIQUE )?(TABLE|INDEX|TRIGGER)(?: IF NOT EXISTS)?\s+(\w+)", sql)
        if obj:
            kind, name = obj.groups()
            if kind == "TABLE" and not self.mysql and name in dialect.OPTIONAL_KEYS:
                if name not in self._objects_cache[kind]:
                    self._query(dialect.create_table(sql, False))
                    self._objects_cache[kind].add(name)
                    self.in_transaction = False
                a, b = dialect.OPTIONAL_KEYS[name]
                self._ddl(f"CREATE UNIQUE INDEX pc_{name} ON {name}({a},{b}) WHERE {b} IS NOT NULL")
                return
            if name in self._objects_cache[kind]:
                return
            if kind == "TABLE":
                sql = dialect.create_table(sql, self.mysql)
            elif kind == "INDEX":
                sql = dialect.create_index(sql, self.mysql)
            elif name == "organization_department_version":
                sql = dialect.department_trigger(self.mysql)
            elif name in ("terminals_code_insert", "terminals_code_update",
                          "checklists_project_month_insert", "checklists_project_month_update"):
                # 分别由唯一索引、提交前双向检查实现。
                return
            else:
                raise sqlite3.OperationalError("未适配的触发器")
            self._query(sql)
            self._objects_cache[kind].add(name)
        elif sql == "ALTER TABLE identity_versions ADD COLUMN hidden_pages TEXT":
            sql = sql.replace("TEXT", dialect.column_type("hidden_pages", self.mysql))
            self._query(dialect.bind(sql, (), self.mysql)[0])
            self._columns.pop("identity_versions", None)
        else:
            raise sqlite3.OperationalError("未适配的表变更")
        self.in_transaction = False

    def prepare(self, purpose, existing=False, fresh=False):
        self._objects_cache = {kind: {r[0] for r in self._query(self._objects(kind))}
                               for kind in ("TABLE", "INDEX", "TRIGGER")}
        tables = self._objects_cache["TABLE"]
        check(not fresh or not tables, 400, "迁移目标必须是独立空库")
        if "pc_storage" not in tables:
            check(not tables and not existing, 400, "请指定独立的空库或已初始化的对应数据库")
            self.execute("CREATE TABLE pc_storage(id INTEGER PRIMARY KEY, purpose TEXT NOT NULL)")
            self.execute("INSERT INTO pc_storage VALUES(1,?)", (purpose,))
            self.raw.commit()
        self.begin(True, purpose)
        return tables - {"pc_storage"}

    def begin(self, write, purpose):
        if self.in_transaction:
            return
        if self.mysql:
            self._query("START TRANSACTION" if write else "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY")
        elif not write:
            import dmPython
            self.raw.txn_isolation = dmPython.ISO_LEVEL_SERIALIZABLE
        self.in_transaction = True
        # 先获取单库写锁，再做任何读改写。不同进程也只会有一个当前写者。
        row = self.execute("SELECT purpose FROM pc_storage WHERE id=1" + (" FOR UPDATE" if write else "")).fetchone()
        check(row and row[0] == purpose, 400, "数据库用途不符，请分开演示、账号业务与身份目录")
        self.purpose = purpose

    def run(self, result, sql, params):
        if sql.startswith(("CREATE ", "ALTER ")):
            self._ddl(sql)
            return result
        if sql in ("BEGIN", "BEGIN IMMEDIATE"):
            self.begin(sql.endswith("IMMEDIATE"), self.purpose)
            return result
        if sql.startswith("RELEASE "):
            if not self.mysql:
                return result  # DM 保存点在事务结束时释放，同名保存点覆盖。
            sql = sql.replace("RELEASE ", "RELEASE SAVEPOINT ", 1)
        if "sqlite_master" in sql:
            lookup = self._objects("TABLE").replace("SELECT TABLE_NAME", "SELECT TABLE_NAME AS name")
            sql = sql.replace("sqlite_master WHERE type='table'", f"({lookup}) pc_tables WHERE name<>'pc_storage'")
            return self._query(sql.replace("?", "%s") if self.mysql else sql, params, result)
        if sql.startswith("PRAGMA table_info(identity_versions)"):
            result.rows = iter(Row((name,), ("name",)) for name in self.columns("identity_versions"))
            return result
        if sql.startswith("PRAGMA foreign_key_check("):
            sql = dialect.foreign_check(sql)
        sql = dialect.statement(sql)
        ignore = "INSERT OR IGNORE" in sql or "DO NOTHING" in sql
        sql = re.sub(r"\s+ON CONFLICT\s*(?:\([^)]*\))?\s*DO NOTHING$", "", sql)
        sql = sql.replace("INSERT OR IGNORE", "INSERT")
        insert = re.match(r"INSERT INTO\s+(\w+)\s+(VALUES|SELECT)\b", sql)
        if insert and insert[1] in dialect.ORDERED:
            sql = sql[:insert.end(1)] + "(" + ",".join(self.columns(insert[1])) + ")" + sql[insert.end(1):]
        writing = sql.startswith(("INSERT ", "DELETE ", "UPDATE "))
        if writing and not self.in_transaction and hasattr(self, "purpose"):
            self.begin(True, self.purpose)
        query, args = dialect.bind(sql, params, self.mysql)
        self._query(query, args, result, ignore=ignore)
        if writing:
            self.total_changes += result.rowcount
            if re.match(r"(INSERT INTO|UPDATE|DELETE FROM)\s+checklists_(reports|project_months)\b", sql):
                self._monthly = True
            if not self.mysql and sql.startswith("INSERT INTO activity_records"):
                result.lastrowid = self._query("SELECT @@IDENTITY").fetchone()[0]
        return result

    def commit(self):
        if self._monthly:
            for left, right, key1, key2 in (("reports", "project_months", "id", "reportId"),
                                            ("project_months", "reports", "reportId", "id")):
                missing = self.execute(f"""SELECT 1 FROM checklists_{left} a
                    WHERE NOT EXISTS (SELECT 1 FROM checklists_{right} b WHERE b.stationId=a.stationId
                    AND b.{key2}=a.{key1} AND b.month=a.month) LIMIT 1""").fetchone()
                check(not missing, 409, "月检项目部登记与原件不符")
        self.raw.commit()
        self.in_transaction = False

    def rollback(self):
        self.raw.rollback()
        self.in_transaction = False


@contextmanager
def session(config, purpose, *, write=False, prepare=False, existing=False, fresh=False):
    with closing(connect(config)) as raw:
        db = Connection(raw, config)
        try:
            if db.mysql:
                db._query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                db._query("SET SESSION innodb_lock_wait_timeout=5")
            if prepare:
                db.prepare(purpose, existing, fresh)
            else:
                db.begin(write, purpose)
            yield db
            if write or prepare:
                db.commit()
            else:
                db.rollback()
        except Exception:
            db.rollback()
            raise
        finally:
            if db._cursor is not None:
                db._cursor.close()
