"""预置虚构站的档案参数，和对应的档案版本在同一事务保存。"""
from decimal import Decimal
import re

from domain import check


FIELDS = {"address", "actualMW", "pvModuleCount"}

VERSIONS = """
    SELECT v.station AS stationId, v.version, v.owner_alias AS ownerAlias, v.description,
           v.status, v.role, v.at, p.address, p.actual_mw AS actualMW, p.pv_module_count AS pvModuleCount
    FROM sites_versions v LEFT JOIN sites_parameters p
        ON p.station=v.station AND p.version=v.version
    WHERE v.station=? ORDER BY v.version DESC"""


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS sites_parameters(
            station TEXT NOT NULL, version INTEGER NOT NULL, address TEXT,
            actual_mw REAL, pv_module_count INTEGER, PRIMARY KEY(station, version))""")


def revision(current, body):
    """缺键沿用上一版，显式空值清除，零保留为已登记值。"""
    address = body.get("address", current["address"])
    if address is not None:
        check(isinstance(address, str), 400, "电站地址须为文本")
        address = address.strip() or None
        if address:
            check("虚构" in address and len(address) <= 120 and
                  not re.search(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]", address),
                  400, "电站地址请填写含“虚构”标识的单行描述，最多 120 字")
    mw = body.get("actualMW", current["actualMW"])
    if mw is not None:
        check(type(mw) in (int, float) and 0 <= mw < 10**12 and Decimal(str(mw)).as_tuple().exponent >= -3,
              400, "实际容量须为非负数，整数最多 12 位，小数最多 3 位")
    count = body.get("pvModuleCount", current["pvModuleCount"])
    if count is not None:
        check(type(count) is int and 0 <= count < 2**53, 400, "光伏组件块数须为可准确记录的非负整数")
    return dict(address=address, actualMW=mw, pvModuleCount=count)


def save(db, sid, version, fields):
    if any(value is not None for value in fields.values()):
        db.execute("""
            INSERT INTO sites_parameters(station,version,address,actual_mw,pv_module_count)
            VALUES (?,?,?,?,?)""",
                   (sid, version, fields["address"], fields["actualMW"], fields["pvModuleCount"]))
