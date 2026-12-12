"""校验 JPEG 的帧、量化表、霍夫曼表及扫描段。无需重建像素或写临时文件。"""
import re

from domain import check


def _valid(condition):
    check(condition, 400, "JPEG 图片不完整或格式无效，请重新选择")


def _number(data):
    return int.from_bytes(data, "big")


def _quantization(data, tables):
    _valid(data)
    while data:
        precision, key = divmod(data[0], 16)
        _valid(precision < 2 and key < 4)
        step = precision + 1
        end = 1 + 64 * step
        _valid(len(data) >= end and all(_number(data[i:i+step]) for i in range(1, end, step)))
        tables.add(key)
        data = data[end:]


def _huffman(data, tables):
    _valid(data)
    while data:
        kind, key = divmod(data[0], 16)
        _valid(kind < 2 and key < 4 and len(data) >= 17)
        lengths = data[1:17]
        count = sum(lengths)
        _valid(0 < count <= 256 and len(data) >= 17 + count)
        symbols = data[17:17+count]
        code, offset, table = 0, 0, []
        for width, n in enumerate(lengths, 1):
            _valid(code + n < 1 << width)
            if n:
                table.append((width, code, symbols[offset:offset+n]))
            code = (code + n) << 1
            offset += n
        tables[kind, key] = table
        data = data[17+count:]


def _frame(data):
    _valid(len(data) >= 6 and data[0] == 8 and 1 <= data[5] <= 4 and len(data) == 6 + 3 * data[5])
    height, width = _number(data[1:3]), _number(data[3:5])
    _valid(width and height)
    components = {}
    for i in range(6, len(data), 3):
        key, sampling, table = data[i:i+3]
        x, y = divmod(sampling, 16)
        _valid(key not in components and 1 <= x <= 4 and 1 <= y <= 4 and table < 4)
        components[key] = (x, y, table)
    return width, height, components


class _Bits:
    """按位核对每个编码块的长度，不生成像素矩阵。"""
    def __init__(self, encoded):
        raw = encoded.replace(b"\xff\x00", b"\xff")
        self.end = len(raw) * 8
        self.data = raw + b"\0\0"
        self.pos = 0

    def peek(self, size):
        offset, used = divmod(self.pos, 8)
        word = _number(self.data[offset:offset+3])
        return word >> (24 - used - size) & ((1 << size) - 1)

    def symbol(self, table):
        _valid(self.pos < self.end)
        word = self.peek(16)
        for width, code, values in table:
            index = (word >> (16 - width)) - code
            if 0 <= index < len(values):
                self.pos += width
                return values[index]
        _valid(False)


def _ac_block(bits, table, first, last, refine, mask):
    """返回非零交流系数的位置及余下的连续空块数。渐进扫描须保留位置以识别细化位。"""
    k = max(1, first)
    while k <= last:
        run, size = divmod(bits.symbol(table), 16)
        if not size and run < 15:
            _valid(first or run == 0)
            remaining = (1 << run) + bits.peek(run) - 1
            bits.pos += run
            if refine:
                bits.pos += bin(mask >> k & ((1 << (last - k + 1)) - 1)).count("1")
            return mask, remaining
        _valid(size <= (1 if refine else 10))
        bits.pos += size
        if refine:
            while k <= last:
                if mask & (1 << k):
                    bits.pos += 1
                elif run:
                    run -= 1
                else:
                    break
                k += 1
        else:
            k += run
        _valid(k <= last)
        if size:
            mask |= 1 << k
        k += 1
    return mask, 0


def _scan(frame, scan, first, last, refine, interval, encoded, nonzero):
    width, height, components = frame
    dx = max(c[0] for c in components.values()) * 8
    dy = max(c[1] for c in components.values()) * 8
    if len(scan) == 1:
        key = next(iter(scan))
        width *= components[key][0]
        height *= components[key][1]
        blocks = [key]
    else:
        blocks = [key for key in scan for _ in range(components[key][0] * components[key][1])]
        _valid(len(blocks) <= 10)
    units = ((width + dx - 1) // dx) * ((height + dy - 1) // dy)
    step = interval or units
    parts = re.split(rb"\xff+([\xd0-\xd7])", encoded)
    _valid(len(parts) == 2 * ((units - 1) // step) + 1)
    for part in range(0, len(parts), 2):
        start = part // 2 * step
        if part:
            _valid(parts[part-1][0] == 0xD0 + (part // 2 - 1) % 8)
        bits = _Bits(parts[part])
        empty = 0
        for unit in range(start, min(start + step, units)):
            for key in blocks:
                dc, ac = scan[key]
                if first == 0:
                    size = 1 if refine else bits.symbol(dc)
                    _valid(size <= 11)
                    bits.pos += size
                if last == 0:
                    continue
                # 渐进交流扫描一次只有一个分量，每个单元对应一个块。
                mask = nonzero.get((key, unit), 0) if first else 0
                if empty:
                    if refine:
                        bits.pos += bin(mask >> first & ((1 << (last - first + 1)) - 1)).count("1")
                    empty -= 1
                else:
                    mask, empty = _ac_block(bits, ac, first, last, refine, mask)
                    if first and mask:
                        nonzero[key, unit] = mask
        _valid(empty == 0 and 0 <= bits.end - bits.pos < 8)


def verify(data):
    _valid(data.startswith(b"\xff\xd8"))
    position, restart = 2, 0
    quantization, tables = set(), {}
    frame = None
    seen, nonzero = {}, {}
    while position < len(data):
        _valid(data[position] == 255)
        while position < len(data) and data[position] == 255:
            position += 1
        _valid(position < len(data))
        marker = data[position]
        position += 1
        if marker == 0xD9:
            _valid(frame and all((key, 0) in seen for key in frame[2]) and position == len(data))
            return
        size = _number(data[position:position+2])
        _valid(2 <= size <= len(data) - position)
        segment = data[position+2:position+size]
        position += size
        if marker == 0xDB:
            _quantization(segment, quantization)
        elif marker == 0xC4:
            _huffman(segment, tables)
        elif marker in (0xC0, 0xC1, 0xC2):
            _valid(frame is None)
            frame = _frame(segment)
            progressive = marker == 0xC2
        elif marker == 0xDD:
            _valid(len(segment) == 2)
            restart = _number(segment)
        elif marker == 0xDA:
            _valid(frame and segment and 1 <= segment[0] <= 4 and len(segment) == 4 + 2 * segment[0])
            components = frame[2]
            first, last, shift = segment[-3:]
            high, low = divmod(shift, 16)
            if progressive:
                _valid(first == last == 0 or (segment[0] == 1 and 1 <= first <= last <= 63))
                _valid(low <= 13 and (not high or high == low + 1))
            else:
                _valid((first, last, shift) == (0, 63, 0))
            scan = {}
            for i in range(1, len(segment) - 3, 2):
                key, selectors = segment[i:i+2]
                _valid(key in components and key not in scan and components[key][2] in quantization)
                dc, ac = divmod(selectors, 16)
                if first == 0:
                    _valid((0, dc) in tables or high)
                else:
                    _valid((key, 0) in seen)
                if last:
                    _valid((1, ac) in tables)
                for index in range(first, last + 1):
                    _valid(seen.get((key, index)) == (high or None))
                    seen[key, index] = low
                scan[key] = (tables.get((0, dc)), tables.get((1, ac)))
            # 扫描内 FF00 是编码字节，FFD0 至 FFD7 是重启标记。
            boundary = re.compile(rb"\xff[^\x00\xd0-\xd7\xff]").search(data, position)
            _valid(boundary and boundary.start() > position)
            encoded = data[position:boundary.start()].rstrip(b"\xff")
            _valid(encoded)
            _scan(frame, scan, first, last, bool(high), restart, encoded, nonzero)
            position = boundary.start()
        else:
            _valid(0xE0 <= marker <= 0xEF or marker == 0xFE)
    _valid(False)
