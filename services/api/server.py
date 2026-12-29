"""电力云平台本机服务，可在独立业务库上启用本机账号。"""
import argparse
import base64
import json
import ssl
import sys
from contextlib import contextmanager, nullcontext
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from secrets import token_hex
from threading import BoundedSemaphore, Lock
from time import perf_counter
from urllib.parse import parse_qs, quote, urlsplit

from database import Database, Error, session, settings
from domain import (Problem, SCOPES, STATIONS, change_task, check, check_snapshot, devices, has_task_withdrawal,
                    imported_forms, initialize, monthly, plans, report_snapshot, revise, task_receipt, task_summary,
                    trial_sites)
from identity import AccountDirectory, Identity
from runtime_log import RuntimeLog, event, resource_group, write_console

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from modules import ACTOR_MODULES, REGISTRY, report_encoding
from modules.assets.register import XLSX_MIME
from modules.sites import trials
from changes import record_changes
from inspection import assignment, reschedule, withdraw, withdrawal_reader
import access_trial
import production_dispatch
import task_batch

ORIGINS = {f"http://{host}:{port}" for host in ("localhost", "127.0.0.1")
           for port in (3100, 5173, 5180)}
SCREEN_ORIGIN = "http://127.0.0.1:3102"
ACCOUNT_ORIGINS = {f"http://{host}:{port}" for host in ("localhost", "127.0.0.1")
                   for port in (3100, 3101)} | {SCREEN_ORIGIN}
WRITE_WAIT_SECONDS = 5.0


def screen_method(url, parts):
    """账号大屏仅使用单独的登录、注销和展示接口。站点权限仍按每次请求核对。"""
    if url.path in ("/api/login", "/api/logout") and not url.query:
        return "POST"
    if parts[:3] != ["", "api", "stations"]:
        return None
    if len(parts) == 3:
        return "GET"
    tail = tuple(parts[4:])
    if tail in (("energy",), ("devices",), ("reports", "annual"), ("defects", "stats"),
                ("inspections", "execution"), ("inspections", "report"), ("production", "tasks")):
        return "GET"
    if len(tail) == 2 and tail[0] == "devices":
        return "GET"
    return None


def request_limit(method, parts):
    """图片、培训 PDF、台账附件和 Excel 工作簿单独限长。普通表单仍用原上限。"""
    if (method == "POST" and len(parts) in (5, 7) and parts[:3] == ["", "api", "stations"]
            and parts[3] and parts[4] == "imagery" and
            (len(parts) == 5 or parts[5] and parts[6] == "recapture")):
        return 2 * 1024 * 1024  # 每批两幅 512 KiB 以内的图和 Base64 编码开销。
    if method == "POST" and len(parts) >= 7 and parts[:3] == ["", "api", "stations"] and parts[3]:
        if len(parts) == 7 and parts[4] in ("tasks", "defects") and parts[5] and parts[6] == "actions":
            return 4 * 1024 * 1024
        if (len(parts) == 8 and parts[4:6] == ["production", "tasks"] and parts[6]
                and parts[7] == "submissions"):
            return 4 * 1024 * 1024
        if len(parts) == 8 and parts[4:6] == ["training", "records"] and parts[6] and parts[7] == "photos":
            return 4 * 1024 * 1024
        if len(parts) == 8 and parts[4:6] == ["training", "records"] and parts[6] and parts[7] == "pdfs":
            return 1024 * 1024  # 一份 512 KiB 原件和编码开销。
        if len(parts) == 8 and parts[4:6] == ["assets", "register"] and parts[6] and parts[7] == "attachments":
            return 1024 * 1024  # 单份 512 KiB 原件经过 Base64 编码，外加文件名与版本等字段。
        if parts[4:] == ["assets", "register", "import.xlsx"]:
            return 384 * 1024  # 256 KiB 工作簿编码后加预检标识。
    return 64 * 1024


def content_disposition(name, mime):
    """导出用完整中文名。已有的 ASCII 名保留给旧下载客户端。"""
    display = name
    if mime in ("text/csv", "application/zip") and not name.startswith("电力云平台-"):
        display = "电力云平台-" + name
    parts = ["attachment"]
    if name.isascii() and all(ch.isalnum() or ch in ".-_" for ch in name):
        parts.append(f'filename="{name}"')
    if len(parts) == 1 or display != name:
        parts.append("filename*=UTF-8''" + quote(display, safe=""))
    return "; ".join(parts)


def _station_tasks(db, sid, *, retained):
    for key, raw in db.execute("SELECT id,data FROM tasks WHERE station=? ORDER BY pc_order DESC", (sid,)):
        task = json.loads(raw)
        check(isinstance(task, dict) and task.get("stationId") == sid and task.get("id") == key,
              409, "巡检任务与本站原号不一致，请核对")
        if has_task_withdrawal(task) == retained:
            yield key, task


def _task_list(db, sid):
    forms = imported_forms(db, sid)
    available = REGISTRY["evidence"].list_verifier(db, sid)
    tasks = []
    for key, task in _station_tasks(db, sid, retained=False):
        task.pop("taskRevision", None)
        summary = task_summary(task, forms.get(key))
        if (not summary.get("historyIncomplete") and not summary.get("itemsIncomplete")
                and task.get("status") != "archived" and available(key, task)):
            summary = task_receipt(summary)
        tasks.append(summary)
    return tasks


def _task_withdrawals(db, sid, role):
    read = withdrawal_reader(db, sid, role)
    items, unverified = [], []
    for key, task in _station_tasks(db, sid, retained=True):
        view = read(key, task)["task"]
        (items if view.get("withdrawn") else unverified).append(view)
    return dict(stationId=sid, items=items, unverified=unverified)


def route(db, method, url, role, body, allowed_stations=None, actor_id=None):
    scope = SCOPES.get(role)
    check(scope, 403, "角色无效")
    path = url.path.rstrip("/").split("/")
    dispatch = path[:4] == ["", "api", "production", "dispatch"]
    directory = path == ["", "api", "stations"]
    station_draft = (len(path) == 7 and path[:3] == ["", "api", "stations"]
                     and path[4:6] == ["organization", "station-drafts"])
    extra = []
    if allowed_stations is not None:
        scope = scope.intersection(allowed_stations)
    elif "S1" in scope and (
            dispatch or directory or station_draft or len(path) >= 4 and path[3].startswith("T")
            or path == ["", "api", "reports", "comparison"] and any(
                sid.startswith("T") for sid in parse_qs(url.query).get("station", []))):
        extra = trial_sites(db)
        scope = scope.union(site["id"] for site in extra)
    if directory or station_draft:
        sites = [s for s in STATIONS + extra if s["id"] in scope]
        if directory and method == "GET":
            return sites
    if dispatch:
        check(not url.query, 400, "多站下达不接受查询参数")
        return production_dispatch.handle(db, method, path[4:], body, role, actor_id, scope)
    if path == ["", "api", "reports", "comparison"]:
        check(method == "GET", 405, "电量对照仅支持查询")
        # 多站表必须共用本次读事务，且按账号与角色的交集逐站核对。
        return REGISTRY["reports"].comparison(db, parse_qs(url.query, keep_blank_values=True), role, scope)
    check(len(path) >= 5 and path[:3] == ["", "api", "stations"], 404, "路径不存在")
    sid, resource, *tail = path[3:]
    check(sid in scope, 403, "无该站权限")
    if resource == "sites" and tail[:1] == ["trials"]:
        check(sid == "S1" and allowed_stations is None, 403, "请在演示模式从一站管理测试站")
        return trials.handle(db, method, tail[1:], parse_qs(url.query, keep_blank_values=True), role, body)
    if resource in REGISTRY:
        query = parse_qs(url.query, keep_blank_values=True)
        if station_draft:
            check(all(isinstance(s.get("name"), str) and s["name"].strip() for s in sites),
                  409, "候选电站资料不完整，请刷新后核对")
            return REGISTRY[resource].handle(db, method, sid, tail, query, role, body,
                                             candidate_station_ids=[s["id"] for s in sites])
        if resource in ACTOR_MODULES:
            return REGISTRY[resource].handle(db, method, sid, tail, query, role, body, actor_id=actor_id)
        return REGISTRY[resource].handle(db, method, sid, tail, query, role, body)
    if resource == "tasks" and tail in (["review"], ["import"]):
        query = parse_qs(url.query, keep_blank_values=True)
        result = task_batch.handle(db, method, sid, tail, query, role, body)
        # 仅装饰对外回执，含相同请求号重取的首次派单快照，不改导入存档或预检。
        if isinstance(result, dict) and "tasks" in result:
            result["tasks"] = [task_receipt(task, imported=tail == ["import"]) for task in result["tasks"]]
        return result
    if method == "GET":
        if resource == "devices" and not tail:
            return list(devices(sid))
        for dev in devices(sid):
            if resource == "devices" and tail == [dev["id"]]:
                return dev
            if resource == "attachments" and tail == [dev["attachmentId"]]:
                return ("device.txt", "text/plain",
                        f"电力云平台 · 虚构样例\n{sid} {dev['name']} {dev['model']}\n")
        if resource in ("energy", "export") and not tail:
            query = parse_qs(url.query, keep_blank_values=True)
            months = query.get("month", ["2026-11"])
            check(len(months) == 1)
            report = monthly(db, sid, months[0])
            enhanced = query.get("includeGeneration", ["0"])
            check(enhanced in (["0"], ["1"]), 400, "发电计划选项须为单个 0 或 1")
            if (resource == "energy" and enhanced == ["1"]) or (resource == "export" and "snapshot" in query):
                # 对账、计划版本和缺报日来自同一个读事务。
                report["generation"] = REGISTRY["generation"].handle(
                    db, "GET", sid, [], {"month": months}, role, {})
                report["snapshot"] = report_snapshot(report)
            if resource == "energy":
                return report
            if "snapshot" in query:
                check_snapshot(query["snapshot"], report["snapshot"])
            csv = "\ufeff电站（虚构样例）,日期,电量(kWh),版本\r\n"
            for day in report["days"]:
                csv += f"{sid},{day['date']},{day['kwh']},{day['version']}\r\n"
            return (f"{sid}-{months[0]}.csv", "text/csv", csv)
        if resource == "energy" and len(tail) == 2 and tail[1] == "history":
            return [dict(r) for r in db.execute(
                "SELECT beforeKwh,kwh,version,reason,role,at FROM revisions "
                "WHERE station=? AND day=? ORDER BY version", (sid, tail[0]))]
        if resource == "plans" and not tail:
            return plans(sid, db)
        if resource == "tasks" and not tail:
            return _task_list(db, sid)
        if resource == "tasks" and tail == ["withdrawals"]:
            check(not url.query, 400, "巡检撤派清单不接受筛选参数")
            return _task_withdrawals(db, sid, role)
        if resource == "tasks" and len(tail) == 2 and tail[1] == "withdrawal":
            check(not url.query, 400, "巡检原单核对不接受筛选参数")
            row = db.execute("SELECT data FROM tasks WHERE station=? AND id=?", (sid, tail[0])).fetchone()
            check(row, 404, "任务不存在")
            read = withdrawal_reader(db, sid, role, tail[0])
            return read(tail[0], json.loads(row[0]))
    if method == "PUT" and resource == "energy" and len(tail) == 1:
        return revise(db, sid, tail[0], role, body)
    if method == "PUT" and resource == "tasks" and len(tail) == 1:
        check(not url.query, 400, "调整巡检计划不接受查询参数")
        return task_receipt(reschedule(db, sid, tail[0], role, body))
    if method == "POST" and resource == "tasks":
        if not tail:
            return task_receipt(change_task(db, sid, None, role, body, snapshot=assignment(db, sid, role, body)))
        if len(tail) == 2 and tail[1] == "withdraw":
            check(not url.query, 400, "巡检撤派不接受查询参数")
            return withdraw(db, sid, tail[0], role, body)
        if len(tail) == 2 and tail[1] == "actions":
            evidence = REGISTRY["evidence"]
            task = change_task(db, sid, tail[0], role, body, save_photos=evidence.save,
                               check_photos=evidence.require_available)
            return task_receipt(task)
    raise Problem(404, "资源不存在")


def local_tls(cert, key):
    if cert is None and key is None:
        return None
    check(cert is not None and key is not None, 400, "HTTPS 须同时指定证书链和私钥文件")
    try:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        # 不从终端请求口令，不在参数中接收口令。
        context.load_cert_chain(cert, key, password=lambda: b"")
        return context
    except (OSError, ValueError):
        raise Problem(400, "HTTPS 初始化失败，请核对本机证书链、私钥文件和运行环境") from None


class LocalServer(ThreadingHTTPServer):
    # 兼容默认监听队列较短的 Python 版本，多个工作台同时打开时避免建连重试。
    request_queue_size = max(ThreadingHTTPServer.request_queue_size, 128)
    runtime_log = None
    tls_context = None

    def finish_request(self, request, client_address):
        if self.tls_context is None:
            return super().finish_request(request, client_address)
        # 在工作线程握手，单个尚未发起握手的连接不阻塞其他请求。
        timeout = request.gettimeout()
        request.settimeout(5)
        try:
            secure = self.tls_context.wrap_socket(request, server_side=True)
        except OSError:
            return
        with secure:
            secure.settimeout(timeout)
            super().finish_request(secure, client_address)

    def server_close(self):
        super().server_close()
        if self.runtime_log:
            self.runtime_log.close()


def report_slot(server, method, parts):
    # 站内报表和演练回执共用计算名额。排队不占数据库事务，发送响应时已归还名额。
    station_report = parts[:3] == ["", "api", "stations"] and (
        parts[4:5] in (["reports"], ["survey-reports"]) or parts[4:6] == ["permit-drills", "receipts"]
    )
    if method == "GET" and (station_report or parts == ["", "api", "reports", "comparison"]):
        return getattr(server, "report_slots", None) or nullcontext()
    return nullcontext()


@contextmanager
def business_transaction(server, *, write):
    # 先在服务内排队，跨进程写入仍由数据库事务串行化。
    gate = getattr(server, "writer", None) if write else None
    if gate is not None:
        deadline = perf_counter() + WRITE_WAIT_SECONDS
        check(gate.acquire(timeout=WRITE_WAIT_SECONDS), 503, "数据库暂不可用")
    try:
        if gate is not None:
            check(perf_counter() < deadline, 503, "数据库暂不可用")
        with session(server.db_path, server.purpose, write=write) as db:
            yield db
    finally:
        if gate is not None:
            gate.release()


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        # 不沿用包含请求地址、查询和来源的默认访问日志。
        if not hasattr(self, "request_id"):
            return
        line = event(self.command, self.resource, code, self.request_id, self.started)
        log = getattr(self.server, "runtime_log", None)
        if log is None:
            self.log_message("%s", line)
        else:
            log.write_event(line)

    def log_error(self, fmt, *args):
        # 协议解析失败时默认错误信息可能包含原始请求行。
        pass

    def log_message(self, fmt, *args):
        write_console(fmt % args)

    @property
    def identity(self):
        return getattr(self.server, "identity", None)

    @property
    def origins(self):
        return ACCOUNT_ORIGINS if self.identity else ORIGINS

    def discard_rejected_body(self):
        # 拒绝后立即关闭连接可能截断 400 或 403。限时分块丢弃，不解析、不占用写事务。
        if self.command not in ("POST", "PUT") or self.headers.get("Expect"):
            return
        timeout = self.connection.gettimeout()
        try:
            remaining = int(self.headers.get("Content-Length", "0"))
            if not 0 < remaining <= 8 * 1024 * 1024:
                return
            deadline = perf_counter() + 0.5
            while remaining:
                wait = deadline - perf_counter()
                if wait <= 0:
                    break
                self.connection.settimeout(wait)
                chunk = self.rfile.read1(min(remaining, 64 * 1024))
                if not chunk:
                    break
                remaining -= len(chunk)
        except (ValueError, OSError):
            pass
        finally:
            self.connection.settimeout(timeout)

    def reply(self, status, data):
        original_text = False
        if isinstance(data, tuple):
            name, mime, content = data
            # 台账文本原件按存入的字节核对。原有演示设备说明是即时拼出的字符串。
            original_text = mime == "text/plain" and isinstance(content, bytes)
            payload = content if isinstance(content, bytes) else content.encode("utf-8")
        else:
            name, mime = None, "application/json"
            if status == 200 and self.resource in ("surveyReports", "defects"):
                payload = report_encoding.response(data)
            else:
                payload = b"" if status == 204 else json.dumps(data).encode()
        self.responding = True
        self.send_response(status)
        self.send_header("X-Request-Id", self.request_id)
        origin = self.headers.get("Origin")
        if origin in self.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            credential = "Authorization" if self.identity else "X-Demo-Role"
            self.send_header("Access-Control-Allow-Headers", "Content-Type, " + credential)
            if origin != SCREEN_ORIGIN:
                self.send_header("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS")
            elif self.screen_action:
                self.send_header("Access-Control-Allow-Methods", self.screen_action + ", OPTIONS")
            self.send_header("Access-Control-Expose-Headers", "Content-Disposition, Content-Digest, X-Request-Id")
        if name:
            self.send_header("Content-Disposition", content_disposition(name, mime))
        if original_text or mime in ("text/csv", "application/zip", "image/png", "image/jpeg", XLSX_MIME):
            digest = base64.b64encode(sha256(payload).digest()).decode("ascii")
            self.send_header("Content-Digest", f"sha-256=:{digest}:")
        self.send_header("Cache-Control", "no-store")
        if mime.startswith("text/") or mime == "application/json":
            mime += "; charset=utf-8"
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def dispatch(self):
        self.started = perf_counter()
        self.request_id = token_hex(12)
        self.resource = "other"
        self.responding = False
        self.screen_action = None
        try:
            origin = self.headers.get("Origin")
            if origin and origin not in self.origins:
                self.discard_rejected_body()
                raise Problem(403, "仅允许本机页面")
            url = urlsplit(self.path)
            segments = url.path.rstrip("/").split("/")
            screen = origin == SCREEN_ORIGIN
            if screen:
                self.screen_action = screen_method(url, segments)
                method = self.command
                if method == "OPTIONS":
                    method = self.headers.get("Access-Control-Request-Method", self.screen_action)
                if not self.screen_action or method != self.screen_action:
                    self.discard_rejected_body()
                    raise Problem(403, "大屏仅支持查看本站数据")
            if self.command == "OPTIONS":
                return self.reply(204, None)
            self.resource = resource_group(segments, REGISTRY)
            body = {}
            if self.command != "GET":
                size = int(self.headers.get("Content-Length", "0"))
                limit = request_limit(self.command, segments)
                if not 0 < size <= limit:
                    self.discard_rejected_body()
                    raise Problem(400, "请求长度无效或超出限制")
                body = json.loads(self.rfile.read(size))
                check(isinstance(body, dict))
            with report_slot(self.server, self.command, segments):
                account = stations = actor_id = None
                login = self.command == "POST" and url.path == "/api/login"
                if self.identity:
                    check("X-Demo-Role" not in self.headers, 403, "账号模式不接受演示角色")
                    authorization = self.headers.get("Authorization")
                    if self.command == "POST" and url.path == "/api/logout":
                        self.identity.logout(authorization, screen=screen)
                        return self.reply(200, {"ok": True})
                else:
                    check("Authorization" not in self.headers, 403, "请连接账号服务")
                    role = self.headers.get("X-Demo-Role", "operator")
                with business_transaction(self.server, write=self.command != "GET" and not login) as db:
                    if self.identity:
                        def restrict(actor, sites, previous=None):
                            return access_trial.access(db, actor, sites, previous)

                        if login:
                            return self.reply(200, self.identity.login(body, restrict=restrict, screen=screen))
                        account = self.identity.current(authorization, restrict=restrict, screen=screen)
                        role, stations, actor_id = account["role"], account["stations"], account["actorId"]
                    before = db.total_changes
                    if segments[:3] == ["", "api", "trial-access"]:
                        check(not url.query, 400, "账号演练不接受查询参数")
                        data = access_trial.handle(db, self.command, segments[3:], body, account,
                                                   self.server.trial_admin)
                    else:
                        data = route(db, self.command, url, role, body, stations, actor_id)
                        # 仅记录本次事务的实际写入。预览与相同请求重试都没有新增业务变更。
                        if self.command != "GET" and db.total_changes > before:
                            record_changes(db, segments, role, actor_id, data)
            self.reply(200, data)
        except Problem as exc:
            self.reply(exc.status, {"error": str(exc)})
        except (ValueError, RecursionError):
            self.reply(400, {"error": "请求格式无效"})
        except Error:
            self.reply(503, {"error": "数据库暂不可用"})
        except Exception:
            if not self.responding:
                self.reply(500, {"error": "本机服务异常，请按请求编号核对运行记录"})
            else:
                self.close_connection = True

    do_OPTIONS = do_GET = do_POST = do_PUT = dispatch


def initialize_business(conn):
    """初始化本机服务及恢复核对共用的业务表结构。"""
    initialize(conn)
    # 影像表外键指向缺陷记录，先建被引用的表。
    for module in sorted(REGISTRY.values(), key=lambda m: m is REGISTRY.get("imagery")):
        module.initialize(conn)
    task_batch.initialize(conn)
    production_dispatch.initialize(conn)
    access_trial.initialize(conn)


@contextmanager
def _initialize(db_path, purpose):
    try:
        with session(db_path, purpose, prepare=True) as conn:
            yield conn
    except Error:
        raise Problem(503, "业务数据库初始化失败，请检查版本、表结构与授权") from None


def create_server(db_path=None, port=0, accounts_path=None, *, runtime_dir=None, trial_admin=None, tls_context=None):
    """CLI 和各端集成测试共用初始化。账号、演示业务、账号业务各用独立库。"""
    if db_path is None:
        db_path = settings()
    check(isinstance(db_path, Database), 400, "请提供业务数据库配置")
    identity = None
    admin = None
    check(trial_admin is None or accounts_path is not None, 400, "虚构账号演练需要独立账号库")
    if accounts_path is not None:
        check(isinstance(accounts_path, Database), 400, "请提供独立账号数据库配置")
        check(db_path.location != accounts_path.location, 400, "账号库须与业务库分开")
        if trial_admin is not None:
            directory = AccountDirectory(accounts_path)
            operator = directory.get(trial_admin)
            check(operator["enabled"] and operator["role"] == "operator" and "S1" in operator["stations"],
                  403, "须指定一站在用运行员的稳定编号")
            admin = trial_admin, directory
        identity = Identity(accounts_path)
    purpose = "business" if identity else "demo"
    with _initialize(db_path, purpose) as conn:
        initialize_business(conn)
        if admin:
            check(access_trial.binding(conn, trial_admin)["profileId"] is None,
                  403, "须指定未关联其他演练档案的运行员")
    server = LocalServer(("127.0.0.1", port), Handler)
    server.tls_context = tls_context
    server.report_slots = BoundedSemaphore(2)
    server.writer = Lock()
    server.db_path = db_path
    server.purpose = purpose
    server.identity = identity
    server.trial_admin = admin
    if runtime_dir is not None:
        try:
            server.runtime_log = RuntimeLog(runtime_dir)
        except OSError:
            server.server_close()
            raise Problem(503, "运行记录目录不可用") from None
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("--port", type=int, default=8100)
    parser.add_argument("--tls-cert", type=Path, help="启用本机 HTTPS，指定 PEM 证书链")
    parser.add_argument("--tls-key", type=Path, help="与本机 HTTPS 证书匹配的 PEM 私钥文件")
    parser.add_argument("--account-mode", action="store_true", help="使用独立的服务端账号库")
    parser.add_argument("--trial-admin", help="仅供隔离演练，指定一站虚构运行员的稳定编号以管理其他虚构账号")
    parser.add_argument("--runtime-dir", type=Path, help="在指定目录下分次保存本机运行记录，默认仅输出到终端")
    args = parser.parse_args()
    try:
        accounts = settings(accounts=True) if args.account_mode else None
        service = create_server(port=args.port, accounts_path=accounts,
                                runtime_dir=args.runtime_dir, trial_admin=args.trial_admin,
                                tls_context=local_tls(args.tls_cert, args.tls_key))
    except Problem as exc:
        parser.error(str(exc))
    with service as server:
        if server.runtime_log:
            print("本次运行记录目录", server.runtime_log.folder, file=sys.stderr)
        server.serve_forever()
