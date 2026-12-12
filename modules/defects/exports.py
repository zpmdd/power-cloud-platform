"""将本站虚构缺陷统计及对应的工单明细写入同一张表。"""

import csv
import io
import re
import unicodedata

from .timestamps import local_time


_COLUMNS = {
    "kind": "行类型", "stationId": "电站编号（虚构样例）", "key": "分组值", "label": "分组名称",
    "count": "缺陷数", "open": "未归档数", "averageElapsedSeconds": "平均流程耗时（秒）",
    "averageRecoverySeconds": "平均发现至记录恢复历时（秒）",
    "id": "缺陷编号", "deviceId": "设备编号", "deviceName": "设备名称", "deviceType": "设备类型",
    "categoryId": "类别编号", "categoryName": "报缺时类别", "status": "当前状态", "level": "等级",
    "shutdown": "停机标志", "lostKwh": "损失电量（kWh）", "reportedAt": "报缺时间（东八区）",
    "discoveredAt": "发现时间（东八区）", "startedAt": "开始处理时间（东八区）",
    "recoveredAt": "记录恢复时间（东八区）", "archivedAt": "归档时间（东八区）",
    "elapsedSeconds": "流程耗时（秒）", "recoverySeconds": "发现至记录恢复历时（秒）",
    "location": "位置", "description": "缺陷描述", "result": "处理结果", "version": "版本",
}
_STATUS = {"reported": "待消缺", "submitted": "待审核", "returned": "已退回", "archived": "已归档"}
_LEVEL = {"general": "一般", "major": "重大", "critical": "紧急"}
_SHUTDOWN = {"true": "已停机", "false": "未停机"}
_DURATION = {"lt1h": "不足 1 小时", "1to24h": "1 至不足 24 小时", "gte24h": "至少 24 小时",
             "unknown": "耗时未知"}
_FORMULA = re.compile(r"^[\s\x00-\x1f\ufeff\u200b-\u200f\u2060]*[=+@-]")


def _cell(value):
    if not isinstance(value, str):
        return value
    value = value.replace("\0", "")
    # 兼顾全角符号及开头的空白、不可见字符，保留原文供人工核对。
    if _FORMULA.match(unicodedata.normalize("NFKC", value)):
        return "'" + value
    return value


def stats_csv(stats, rows, categories):
    sid = stats["stationId"]
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=_COLUMNS, quoting=csv.QUOTE_ALL)
    writer.writerow(_COLUMNS)

    def write(kind, **fields):
        fields.update(kind=kind, stationId=sid)
        writer.writerow({key: _cell(value) for key, value in fields.items() if key in _COLUMNS})

    if rows:
        write("合计", count=stats["total"], open=stats["open"],
              averageElapsedSeconds=stats["averageElapsedSeconds"],
              averageRecoverySeconds=stats["averageRecoverySeconds"])
        # 分组按稳定编号，名称取本站当前类别。明细始终保留报缺时的名称。
        names = {c["id"]: c["name"] for c in categories}
        devices = {r["deviceId"]: r["deviceName"] for r in rows if r["deviceId"]}
        groups = (
            ("状态", "byStatus", _STATUS), ("设备类型", "byDeviceType", {}),
            ("缺陷类别", "byCategory", names), ("设备", "byDevice", devices),
            ("停机标志", "byShutdown", _SHUTDOWN), ("流程耗时", "byElapsed", _DURATION),
            ("发现至记录恢复历时", "byRecovery", _DURATION),
        )
        for kind, field, labels in groups:
            for key, count in stats[field].items():
                write(kind, key=key, label=labels.get(key, key), count=count)
        for row in rows:
            detail = dict(row, status=_STATUS.get(row["status"], row["status"]),
                          level=_LEVEL.get(row["level"], row["level"]),
                          shutdown=_SHUTDOWN["true" if row["shutdown"] else "false"])
            for key in ("reportedAt", "discoveredAt", "startedAt", "recoveredAt", "archivedAt"):
                stamp = local_time(row[key])
                detail[key] = stamp.isoformat() if stamp is not None else None
            write("明细", **detail)
    return f"{sid}-defects-stats.csv", "text/csv", "\ufeff" + output.getvalue()
