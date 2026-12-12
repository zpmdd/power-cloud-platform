"""仅供本机开发，角色由演示界面选择。"""
import argparse
import json
import sqlite3
import sys
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

from domain import (Problem, SCOPES, STATIONS, change_task, check, devices,
                    initialize, monthly, plans, revise)

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from modules import REGISTRY

ORIGINS = {f"http://{host}:{port}" for host in ("localhost", "127.0.0.1")
           for port in (3100, 5173, 5180)}


def route(db, method, url, role, body):
    scope = SCOPES.get(role)
    check(scope, 403, "角色无效")
    path = url.path.rstrip("/").split("/")
    if method == "GET" and path == ["", "api", "stations"]:
        return [s for s in STATIONS if s["id"] in scope]
    check(len(path) >= 5 and path[:3] == ["", "api", "stations"], 404, "路径不存在")
    sid, resource, *tail = path[3:]
    check(sid in scope, 403, "无该站权限")
    if resource in REGISTRY:
        query = parse_qs(url.query, keep_blank_values=True)
        return REGISTRY[resource].handle(db, method, sid, tail, query, role, body)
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
            months = parse_qs(url.query, keep_blank_values=True).get("month", ["2026-11"])
            check(len(months) == 1)
            report = monthly(db, sid, months[0])
            if resource == "energy":
                return report
            csv = "\ufeff电站（虚构样例）,日期,电量(kWh),版本\r\n"
            for day in report["days"]:
                csv += f"{sid},{day['date']},{day['kwh']},{day['version']}\r\n"
            return (f"{sid}-{months[0]}.csv", "text/csv", csv)
        if resource == "energy" and len(tail) == 2 and tail[1] == "history":
            return [dict(r) for r in db.execute(
                "SELECT beforeKwh,kwh,version,reason,role,at FROM revisions "
                "WHERE station=? AND day=? ORDER BY version", (sid, tail[0]))]
        if resource == "plans" and not tail:
            return plans(sid)
        if resource == "tasks" and not tail:
            return [json.loads(r[0]) for r in db.execute(
                "SELECT data FROM tasks WHERE station=? ORDER BY rowid DESC", (sid,))]
    if method == "PUT" and resource == "energy" and len(tail) == 1:
        return revise(db, sid, tail[0], role, body)
    if method == "POST" and resource == "tasks":
        if not tail or (len(tail) == 2 and tail[1] == "actions"):
            return change_task(db, sid, tail[0] if tail else None, role, body)
    raise Problem(404, "资源不存在")


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, data):
        if isinstance(data, tuple):
            name, mime, content = data
            payload = content if isinstance(content, bytes) else content.encode("utf-8")
        else:
            name, mime = None, "application/json"
            payload = b"" if status == 204 else json.dumps(data).encode()
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Demo-Role")
            self.send_header("Access-Control-Allow-Methods", "GET, PUT, POST, OPTIONS")
            self.send_header("Access-Control-Expose-Headers", "Content-Disposition")
        if name:
            if name.isascii() and all(ch.isalnum() or ch in ".-_" for ch in name):
                filename = f'filename="{name}"'
            else:
                filename = "filename*=UTF-8''" + quote(name, safe="")
            self.send_header("Content-Disposition", "attachment; " + filename)
        self.send_header("Cache-Control", "no-store")
        if mime.startswith("text/") or mime == "application/json":
            mime += "; charset=utf-8"
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def dispatch(self):
        try:
            origin = self.headers.get("Origin")
            check(not origin or origin in ORIGINS, 403, "仅允许本机演示页面")
            if self.command == "OPTIONS":
                return self.reply(204, None)
            body = {}
            if self.command != "GET":
                size = int(self.headers.get("Content-Length", "0"))
                check(0 < size <= 65536)
                body = json.loads(self.rfile.read(size))
                check(isinstance(body, dict))
            with closing(sqlite3.connect(self.server.db_path)) as db, db:
                db.row_factory = sqlite3.Row
                db.execute("BEGIN" if self.command == "GET" else "BEGIN IMMEDIATE")
                data = route(db, self.command, urlsplit(self.path),
                             self.headers.get("X-Demo-Role", "operator"), body)
            self.reply(200, data)
        except Problem as exc:
            self.reply(exc.status, {"error": str(exc)})
        except (ValueError, RecursionError):
            self.reply(400, {"error": "请求格式无效"})
        except sqlite3.Error:
            self.reply(503, {"error": "数据库暂不可用"})

    do_OPTIONS = do_GET = do_POST = do_PUT = dispatch


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8100)
    parser.add_argument("--db", type=Path, default=Path("local/demo.sqlite"))
    args = parser.parse_args()
    args.db.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(args.db)) as conn, conn:
        conn.row_factory = sqlite3.Row
        initialize(conn)
        for module in REGISTRY.values():
            module.initialize(conn)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.db_path = args.db
        server.serve_forever()
