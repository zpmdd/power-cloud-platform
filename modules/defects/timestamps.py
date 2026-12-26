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


def matches_dates(row, filters):
    """按东八区判断报缺与发现日期，不依赖数据库会话时区。"""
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
