"""航巡报告按顶层数组分段编码，快照和 HTTP 响应分别沿用原 JSON 格式。"""
from hashlib import sha256
from io import BytesIO
import json


_BATCH = 16


def _parts(report, encoder):
    if not any(isinstance(v, list) and len(v) > _BATCH for v in report.values()):
        yield encoder.encode(report).encode()
        return
    comma = encoder.item_separator.encode()
    yield b"{"
    for index, key in enumerate(sorted(report) if encoder.sort_keys else report):
        if index:
            yield comma
        yield (encoder.encode(key) + encoder.key_separator).encode()
        value = report[key]
        if not isinstance(value, list) or len(value) <= _BATCH:
            yield encoder.encode(value).encode()
            continue
        yield b"["
        for offset in range(0, len(value), _BATCH):
            if offset:
                yield comma
            # 切片始终为完整数组，仅去掉这批最外侧的一对方括号。
            yield encoder.encode(value[offset:offset + _BATCH])[1:-1].encode()
        yield b"]"
    yield b"}"


def snapshot(report):
    encoder = json.JSONEncoder(sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
    digest = sha256()
    for part in _parts(report, encoder):
        digest.update(part)
    return digest.hexdigest()


def response(report):
    body = BytesIO()
    for part in _parts(report, json.JSONEncoder()):
        body.write(part)
    return body.getvalue()
