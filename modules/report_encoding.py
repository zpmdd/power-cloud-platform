"""按批编码报表及工单列表。快照和 HTTP 正文分别保留原 JSON 格式。"""
from hashlib import sha256
from io import BytesIO
import json


_BATCH = 16


def _values(value, encoder):
    if not isinstance(value, list) or len(value) <= _BATCH:
        yield encoder.encode(value).encode()
        return
    yield b"["
    for offset in range(0, len(value), _BATCH):
        if offset:
            yield encoder.item_separator.encode()
        # 切片始终为完整数组，仅去掉这批最外侧的一对方括号。
        yield encoder.encode(value[offset:offset + _BATCH])[1:-1].encode()
    yield b"]"


def _parts(report, encoder):
    if not isinstance(report, dict) or not any(isinstance(v, list) and len(v) > _BATCH for v in report.values()):
        yield from _values(report, encoder)
        return
    yield b"{"
    for index, key in enumerate(sorted(report) if encoder.sort_keys else report):
        if index:
            yield encoder.item_separator.encode()
        yield (encoder.encode(key) + encoder.key_separator).encode()
        yield from _values(report[key], encoder)
    yield b"}"


def snapshot(report, *, filters=None):
    encoder = json.JSONEncoder(sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    digest = sha256()
    # 缺陷统计沿用 [筛选条件, 报告]，即使没有筛选也要写入空对象。航巡报告只写报告本身。
    if filters is not None:
        digest.update(("[" + encoder.encode(filters) + ",").encode())
    for part in _parts(report, encoder):
        digest.update(part)
    if filters is not None:
        digest.update(b"]")
    return digest.hexdigest()


def response(report):
    body = BytesIO()
    for part in _parts(report, json.JSONEncoder()):
        body.write(part)
    return body.getvalue()
