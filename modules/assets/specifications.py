"""本站已有设备的虚构铭牌和关联线路参数，按设备独立追加版本。"""

import csv
import hashlib
import io
import json

from database import IntegrityError
from domain import Problem, check, now, verify_version

from .register import _csv_bytes


_HEADER = ("电站编号", "设备编号", "参数版本", "部件编号", "关联线路标识", "参数名称", "参数值", "计量单位")
_PART = (
    "额定电压",
    "主母线电流",
    "额定频率",
    "额定电流",
    "额定短时耐受电流/持续时间",
    "额定峰值耐受电流",
    "隔离开关合母线转换电流",
    "机构功率",
    "电机额定电压",
    "分合闸线圈额定电压",
    "断路器额定压力",
    "断路器最低功能压力",
    "母线隔室气体额定压力",
    "额定操作顺序",
    "额定短时工频耐受电压",
    "额定雷电冲击电压",
    "生产日期",
)
_LINE = (
    "线路类型",
    "接线方式",
    "线路电压等级（千伏）",
    "线径大小",
    "导线的种类",
    "杆塔类型",
    "杆塔基数",
    "电缆",
    "线路长度（公里）",
    "线路地形地貌",
)


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS assets_spec_versions(
            station TEXT NOT NULL, device TEXT NOT NULL, version INTEGER NOT NULL,
            at TEXT NOT NULL, role TEXT NOT NULL, data TEXT NOT NULL,
            PRIMARY KEY(station, device, version),
            FOREIGN KEY(station, device) REFERENCES assets_positions(station, device))
    """)


def _current(db, dev):
    row = db.execute("""
        SELECT version, data FROM assets_spec_versions
        WHERE station=? AND device=? ORDER BY version DESC LIMIT 1
    """, (dev["stationId"], dev["id"])).fetchone()
    return (row["version"], json.loads(row["data"])) if row else (0, [])


def _group_parameters(rows):
    by_part = {}
    lines = []
    for row in rows:
        if row["partId"]:
            by_part.setdefault(row["partId"], []).append(row)
        else:
            lines.append(row)
    # 补录的铭牌参数按样表顺序展示，保留各自登记时的版本和来源行号。
    order = {name: i for i, name in enumerate(_PART)}
    for properties in by_part.values():
        properties.sort(key=lambda row: order.get(row["name"], len(order)))
    return by_part, lines


def details(db, dev):
    version, rows = _current(db, dev)
    if not version:
        return {}
    by_part, lines = _group_parameters(rows)
    parts = [dict(part, properties=by_part[part["id"]]) if part["id"] in by_part else part
             for part in dev["components"]]
    return dict(components=parts, lineParameters=lines, specificationVersion=version)


def template(dev, version):
    out = io.StringIO(newline="")
    writer = csv.writer(out)
    writer.writerow(_HEADER)
    prefix = (dev["stationId"], dev["id"], version)
    for part in dev["components"]:
        writer.writerows((*prefix, part["id"], "", name, "", "") for name in _PART)
    writer.writerows((*prefix, "", "", name, "", "") for name in _LINE)
    return out.getvalue()


def _key(row):
    return row["partId"], row["lineId"], row["name"]


def prepare(dev, version, rows, text):
    """空值跳过，同一部件或同一设备内线路标识的同名参数只出现一次。"""
    parts = {part["id"] for part in dev["components"]}
    reader = csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline=""), strict=True)
    merged = {_key(row): row for row in rows}
    changes = []
    seen = set()
    try:
        check(next(reader, None) == list(_HEADER), 400, "请保留部件样表的表头和列顺序")
        for cells in reader:
            if not cells:
                continue
            line = reader.line_num
            prefix = f"第 {line} 行"
            check(len(cells) == len(_HEADER), 400, prefix + "应为八列")
            sid, device, saved, part, ref, name, value, unit = (cell.strip() for cell in cells)
            check((sid, device) == (dev["stationId"], dev["id"]), 400, prefix + "与本站所选设备不符")
            check(saved == str(version), 409, prefix + "的参数版本已变化，请重新下载样表")
            if not value:
                check(not unit, 400, prefix + "只有单位，请填写参数值或留空两列")
                continue
            check((part in parts and not ref and name in _PART) or (not part and ref and name in _LINE),
                  400, prefix + "请核对本设备的部件编号或填写关联线路标识，并保留对应的参数名称")
            check(len(ref) <= 64 and len(value) <= 200 and len(unit) <= 24 and
                  all(cell.isprintable() for cell in (ref, value, unit)), 400,
                  prefix + "线路标识、参数值、单位应为单行文本，分别不超过 64、200、24 字")
            key = part, ref, name
            check(key not in seen, 400, prefix + "与前面的参数重复")
            seen.add(key)
            old = merged.get(key)
            if old and (old["value"], old["unit"]) == (value, unit):
                continue
            row = dict(partId=part, lineId=ref, name=name, value=value, unit=unit,
                       sourceLine=line, version=version + 1)
            merged[key] = row
            changes.append(dict(row, previous=old))
    except csv.Error:
        raise Problem(400, f"第 {reader.line_num} 行 CSV 格式错误") from None
    check(changes, 400, "没有可导入的变更，请填写需要登记的参数值")
    return changes, list(merged.values())


def handle(db, method, dev, action, role, body):
    check(role == "operator", 403, "仅运行员可下载样表或导入部件参数")
    sid, did = dev["stationId"], dev["id"]
    version, rows = _current(db, dev)
    if method == "GET" and action == "template":
        return f"部件与线路参数-{did}（虚构样表）.csv", "text/csv", "\ufeff" + template(dev, version)
    check(method == "POST" and action == "import", 404, "资源不存在")
    preview = body.get("preview")
    check(type(preview) is bool, 400, "请指定预检或确认操作")
    fields = {"preview", "csv"} if preview else {"preview", "csv", "previewId", "version"}
    check(body.keys() == fields, 400, "请使用部件样表预检后再确认")
    raw = _csv_bytes(body["csv"])
    # 与台账 CSV 读取器使用同一摘要，设备和版本同时校验样表每一行。
    digest = hashlib.sha256(sid.encode() + b"\0" + raw).hexdigest()
    if not preview:
        verify_version(body, version)
        check(body["previewId"] == digest, 409, "样表发生变化，请重新预检")
    changes, merged = prepare(dev, version, rows, body["csv"])
    result = dict(stationId=sid, deviceId=did, previewId=digest)
    if preview:
        return dict(result, version=version, changes=changes)

    if not db.in_transaction:
        db.begin_write()
    try:
        db.execute("""
            INSERT INTO assets_spec_versions(station, device, version, at, role, data)
            VALUES(?,?,?,?,?,?)
        """, (sid, did, version + 1, now(), role, json.dumps(merged, ensure_ascii=False)))
    except IntegrityError as exc:
        raise Problem(409, "设备参数已变化，请重新下载样表") from exc
    return dict(result, version=version + 1, imported=len(changes))
