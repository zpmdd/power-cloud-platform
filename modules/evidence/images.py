"""校验虚构样例图卡和选取的本机图片。按原字节保存，不依赖扩展名推断格式。"""
import base64
import binascii
import struct
import zlib
from uuid import uuid4

from domain import Problem, check

from . import jpeg


MAX_BYTES = 512 * 1024
TYPES = {"data:image/png;base64": "image/png", "data:image/jpeg;base64": "image/jpeg"}


def new_photo_id():
    """保留 32 位十六进制编号，用 UUIDv8 区分必须带校验依据的新图和旧版 UUIDv4。"""
    value = uuid4().hex
    return value[:12] + "8" + value[13:]


def valid_name(name):
    return (isinstance(name, str) and bool(name.strip()) and name.isprintable()
            and not any(c in name for c in "/\\"))


def decode(photo):
    check(photo.keys() == {"name", "dataUrl"}, 400, "请提供照片名称和数据")
    name, url = photo["name"], photo["dataUrl"]
    check(valid_name(name), 400, "请使用不含路径的照片名称")
    check(isinstance(url, str), 400, "照片数据无效")
    header, _, payload = url.partition(",")
    check(header in TYPES and payload, 400, "请选择 PNG 或 JPEG 格式的照片")
    check(len(payload) <= 4 * ((MAX_BYTES + 2) // 3), 400, "每张照片不能超过 512 KiB")
    try:
        data = base64.b64decode(payload, validate=True)
    except (ValueError, binascii.Error):
        raise Problem(400, "照片编码无效，请重新选择") from None
    check(len(data) <= MAX_BYTES, 400, "每张照片不能超过 512 KiB")
    check(base64.b64encode(data).decode("ascii") == payload, 400, "照片编码无效，请重新选择")
    mime = TYPES[header]
    verify(mime, data)
    return name.strip(), mime, data


def verify(mime, data):
    if mime == "image/png":
        _png(data)
    else:
        check(mime == "image/jpeg", 400, "请选择 PNG 或 JPEG 格式的照片")
        jpeg.verify(data)


def _valid(condition):
    check(condition, 400, "PNG 图片不完整或格式无效，请重新选择")


def _png(data):
    _valid(data.startswith(b"\x89PNG\r\n\x1a\n"))
    offset = 8
    pixels = bytearray()
    palette = False
    last = None
    while offset + 12 <= len(data):
        size, kind = struct.unpack_from(">I4s", data, offset)
        end = offset + 8 + size
        _valid(end + 4 <= len(data))
        _valid(zlib.crc32(data[offset+4:end]) == struct.unpack_from(">I", data, end)[0])
        chunk = data[offset+8:end]
        if last is None:
            _valid(kind == b"IHDR" and size == 13)
            width, height, depth, color, compression, filtering, interlace = struct.unpack(">IIBBBBB", chunk)
            depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
            _valid(0 < width < 2**31 and 0 < height < 2**31 and depth in depths.get(color, ()))
            _valid(compression == filtering == 0 and interlace in (0, 1))
        elif kind == b"PLTE":
            _valid(not palette and not pixels and color not in (0, 4) and 0 < size <= 768 and size % 3 == 0)
            _valid(color != 3 or size // 3 <= 2**depth)
            palette = True
        elif kind == b"IDAT":
            _valid(color != 3 or palette)
            _valid(not pixels or last == b"IDAT")
            pixels.extend(chunk)
        elif kind == b"IEND":
            _valid(size == 0 and end + 4 == len(data) and pixels)
            channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
            _scanlines(pixels, width, height, depth * channels[color], interlace)
            return
        else:
            _valid(kind.isalpha() and kind[:1].islower())
        last, offset = kind, end + 4
    _valid(False)


def _scanlines(pixels, width, height, bits, interlace):
    # 普通图一次扫描，Adam7 按七个子图分别计算行宽。分段解压，检查每行滤波字节及长度。
    passes = [(0, 0, 1, 1)]
    if interlace:
        passes = [(0, 0, 8, 8), (4, 0, 8, 8), (0, 4, 4, 8), (2, 0, 4, 4),
                  (0, 2, 2, 4), (1, 0, 2, 2), (0, 1, 1, 2)]
    decoder = zlib.decompressobj()
    try:
        for x, y, dx, dy in passes:
            columns, rows = len(range(x, width, dx)), len(range(y, height, dy))
            if not columns or not rows:
                continue
            stride = 1 + (columns * bits + 7) // 8
            remaining = rows * stride
            while remaining:
                block = decoder.decompress(pixels, min(65536, remaining))
                pixels = decoder.unconsumed_tail
                _valid(block and max(block[remaining % stride::stride], default=0) <= 4)
                remaining -= len(block)
        _valid(not decoder.decompress(pixels, 1) and decoder.eof and not decoder.unused_data)
    except zlib.error:
        raise Problem(400, "PNG 图像数据无效，请重新选择") from None
