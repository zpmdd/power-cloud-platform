"""只读换算有明确时区的缺陷时间，保留数据库原值。"""

from datetime import datetime, timedelta, timezone


_EAST = timezone(timedelta(hours=8))


def local_time(value):
    if not isinstance(value, str):
        return None
    try:
        # Python 3.9 的 fromisoformat 还不识别 UTC 末尾的 Z。
        stamp = datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
        return stamp.astimezone(_EAST) if stamp.tzinfo is not None else None
    except (ValueError, OverflowError):
        return None


def local_day_sql(column):
    # SQLite 会把无时区值当作 UTC。仅对显式带 Z 或 ±HH:MM 的时间求东八区日期。
    return f"""CASE WHEN {column} GLOB '*Z' OR {column} GLOB '*[+-]??:??'
               THEN date({column}, '+8 hours') END"""
