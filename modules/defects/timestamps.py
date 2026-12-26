"""只读换算有明确时区的缺陷时间，保留数据库原值。"""

import re
from datetime import datetime, timedelta, timezone


_EAST = timezone(timedelta(hours=8))
_STAMP = re.compile(
    r"([0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(?::[0-9]{2})?)"
    r"(?:\.([0-9]{1,6}))?(Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)


def local_time(value):
    match = _STAMP.fullmatch(value) if isinstance(value, str) else None
    if not match:
        return None
    clock, fraction, offset = match.groups()
    if fraction:
        if len(clock) != 19:
            return None
        # Python 3.9 只接受三位或六位小数，且不识别 UTC 末尾的 Z。
        clock += "." + fraction.ljust(6, "0")
    try:
        stamp = datetime.fromisoformat(clock + ("+00:00" if offset == "Z" else offset))
        # 两端都是固定偏移，直接平移，避免合法的年初时间先换算到 UTC 时跨过年份下界。
        delta = _EAST.utcoffset(None) - stamp.utcoffset()
        return stamp.replace(tzinfo=_EAST) + delta
    except (ValueError, OverflowError):
        return None


def elapsed(start, end):
    begin, finish = local_time(start), local_time(end)
    if begin is None or finish is None or finish < begin:
        return None
    return (finish - begin) // timedelta(seconds=1)


def in_report_month_sql(column):
    # :month 已校验为 1000-01 至 9999-12。原偏移在 ±23:59 内，换到东八区
    # 最多往后跨两日或往前跨一日。先排除远期记录，再对候选做完整校验和换算。
    return f"""({column} >= date(:month || '-01', '-2 days')
        AND (:month='9999-12' OR {column} < date(:month || '-01', '+1 month', '+1 day'))
        AND substr({local_day_sql(column)},1,7)=:month)"""


def date_range_sql(column, filters, start, end):
    """参数名由调用方固定，日期已校验。有边界时最后一项为东八区精确换算，之前各项按原日期粗筛。"""
    clauses = []
    if start in filters:
        clauses.append(f"{column} >= date(:{start}, '-2 days')")
    # 原时间最多比东八区晚一天。年份上限的最后两天无法计算排他上界。
    if end in filters and filters[end] < "9999-12-30":
        clauses.append(f"{column} < date(:{end}, '+2 days')")
    if start in filters and end in filters:
        clauses.append(f"{local_day_sql(column)} BETWEEN :{start} AND :{end}")
    elif start in filters:
        clauses.append(f"{local_day_sql(column)} >= :{start}")
    elif end in filters:
        clauses.append(f"{local_day_sql(column)} <= :{end}")
    return clauses


def local_day_sql(column):
    # 日期归属只依赖整分钟。先验证原日期和秒，避免无效日、24 时或小数舍入挤到下月。
    day = f"substr({column},1,10)"
    utc = f"substr({column},-1)='Z'"
    seconds = f"substr({column},17,length({column})-16-(CASE WHEN {utc} THEN 1 ELSE 6 END))"
    # 偏移可含半小时或负零小时。按分钟换算，不依赖 SQLite 对时区范围的取值限制。
    offset = f"""CASE WHEN {utc} THEN 0
        WHEN {column} GLOB '*[+-][0-2][0-9]:[0-5][0-9]' AND substr({column},-5,2)<='23'
        THEN (substr({column},-5,2)*60+substr({column},-2)) *
             (CASE WHEN substr({column},-6,1)='-' THEN -1 ELSE 1 END) END"""
    # 原年份至少 0001，东八区最多前移一天。排除 SQLite 允许但业务日期无效的 0000 年末。
    shifted = f"date(substr({column},1,16), (480-({offset})) || ' minutes')"
    return f"""CASE WHEN {day} >= '0001-01-01' AND date({day}, '+0 days')={day}
        AND substr({column},11,6) GLOB '[T ][0-2][0-9]:[0-5][0-9]' AND substr({column},12,2)<='23'
        AND ({seconds}='' OR {seconds} GLOB ':[0-5][0-9]' OR
            ({seconds} GLOB ':[0-5][0-9].*' AND length({seconds}) BETWEEN 5 AND 10
             AND substr({seconds},5) NOT GLOB '*[^0-9]*'))
        THEN nullif({shifted},'0000-12-31') END"""


def matches_dates(row, filters):
    """服务端数据库沿用同一东八区解析器，避免依赖会话时区及 SQLite 日期函数。"""
    for field, start, end in (("reportedAt", "startDate", "endDate"),
                              ("discoveredAt", "discoveredFrom", "discoveredTo")):
        month = filters.get("month") if field == "reportedAt" else None
        if not month and start not in filters and end not in filters:
            continue
        stamp = local_time(row[field])
        if stamp is None:
            return False
        day = stamp.date().isoformat()
        if month and month != day[:7]:
            return False
        if day < filters.get(start, day) or day > filters.get(end, day):
            return False
    return True
