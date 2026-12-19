"""只统计本机请求结果。记录格式采用固定类别，不保留业务字段。"""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path
import re
import sys
from tempfile import mkdtemp
from threading import Lock
from time import perf_counter

NAME = "requests.log"
BACKUPS = 2
METHODS = {"GET", "PUT", "POST", "OPTIONS", "other"}
ZONE = timezone(timedelta(hours=8))
_console_lock = Lock()


def write_console(line):
    # 并发请求共享终端。正文和换行一起写，避免无缓冲输出把两条记录拼到同一行。
    try:
        with _console_lock:
            stream = sys.stderr
            if stream is not None:
                stream.write(line + "\n")
    except (OSError, ValueError):
        pass


def resource_group(parts, modules):
    # 模块编号来自服务注册表。站号、单号、筛选条件与未知路径均不回显。
    if parts in (["", "api", "login"], ["", "api", "logout"]) or parts[:3] == ["", "api", "trial-access"]:
        return "identity"
    if parts == ["", "api", "reports", "comparison"]:
        return "reports"
    if parts[:4] == ["", "api", "production", "dispatch"]:
        return "production"
    if parts == ["", "api", "stations"]:
        return "stations"
    if len(parts) >= 5 and parts[:3] == ["", "api", "stations"]:
        item = parts[4]
        if item in modules and item in ("permit-drills", "survey-reports"):
            # 运行记录只接受字母分类。
            return "permitDrills" if item == "permit-drills" else "surveyReports"
        if item in modules or item in ("tasks", "energy", "export", "plans", "attachments", "devices"):
            return item
    return "other"


def result(status):
    if status < 400:
        return "ok"
    return {400: "invalid", 401: "login", 403: "denied", 404: "missing",
            409: "conflict", 503: "unavailable"}.get(status, "server" if status >= 500 else "request")


def event(method, category, status, request_id, started):
    return json.dumps(dict(time=datetime.now(ZONE).isoformat(timespec="milliseconds"),
                           requestId=request_id, method=method if method in METHODS else "other",
                           resource=category, status=int(status), result=result(int(status)),
                           durationMs=round((perf_counter() - started) * 1000, 3)),
                      separators=(",", ":"))


class RuntimeLog(RotatingFileHandler):
    """每次启动使用独立目录，避免新进程续写或轮转其他服务的记录。"""
    def __init__(self, root, limit=2 * 1024 * 1024):
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.folder = Path(mkdtemp(prefix="api-", dir=str(root)))
        super().__init__(str(self.folder / NAME), maxBytes=limit, backupCount=BACKUPS, encoding="utf-8")

    def write_event(self, line):
        self.handle(logging.LogRecord("runtime", logging.INFO, "", 0, line, (), None))

    def handleError(self, record):
        # 业务事务已经结束。诊断介质的故障不能使已提交的业务误报失败。
        write_console(f"运行记录写入失败，改用终端输出 {record.msg}")


def _unique_fields(pairs):
    record = dict(pairs)
    if len(record) != len(pairs):
        raise ValueError
    return record


def summarize(folder, request_id=None):
    """用于停服后的单次运行汇总。出现损坏行时显式报错，避免低估失败次数。"""
    counts, errors, durations = Counter(), Counter(), []
    seen = set()
    match = None
    for number in range(BACKUPS, -1, -1):
        part = folder / (NAME + (f".{number}" if number else ""))
        if number and not part.exists():
            continue
        with part.open(encoding="utf-8") as stream:
            for index, line in enumerate(stream, 1):
                try:
                    item = json.loads(line, object_pairs_hook=_unique_fields)
                    status, elapsed = item["status"], item["durationMs"]
                    stamp = datetime.fromisoformat(item["time"])
                    if (set(item) != {"time", "requestId", "method", "resource", "status", "result", "durationMs"}
                            or stamp.tzinfo != ZONE or stamp.isoformat(timespec="milliseconds") != item["time"]
                            or type(status) is not int or not 100 <= status <= 599
                            or type(elapsed) not in (int, float) or not 0 <= elapsed < float("inf")
                            or item["method"] not in METHODS or item["result"] != result(status)
                            or not re.fullmatch(r"[a-zA-Z]{1,48}", item["resource"])
                            or not re.fullmatch(r"[a-f0-9]{24}", item["requestId"])):
                        raise ValueError
                except (KeyError, TypeError, ValueError, RecursionError):
                    raise ValueError(f"{part.name} 第 {index} 行无法核对") from None
                if item["requestId"] in seen:
                    raise ValueError(f"{part.name} 第 {index} 行请求编号重复")
                seen.add(item["requestId"])
                if request_id and item["requestId"] == request_id:
                    match = item
                counts[item["result"]] += 1
                if status >= 500:
                    errors[item["resource"]] += 1
                durations.append(elapsed)
    if request_id:
        if not match:
            raise ValueError("保留的记录中没有此请求编号")
        return match
    durations.sort()
    return dict(total=len(durations), results=dict(counts), serverErrors=dict(errors),
                p95Ms=durations[(95 * len(durations) - 1) // 100] if durations else None)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="单次启动的运行目录")
    parser.add_argument("--request-id", help="按请求编号查询一条记录")
    args = parser.parse_args()
    try:
        print(json.dumps(summarize(args.folder, args.request_id), ensure_ascii=False, indent=2))
    except (OSError, ValueError) as issue:
        parser.error(str(issue))
