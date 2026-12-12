"""为只读样例生成 PDF 1.4。使用阅读器提供的中文字体和标准 Helvetica。"""


def _text(x, y, size, text, color="0.09 0.18 0.28"):
    # 字段统一为十六进制字符串，和 PDF 绘图指令分离。
    if text.isascii():
        font, encoded = "Latin", text.encode("ascii")
    else:
        font, encoded = "Han", text.encode("utf-16-be")
    return f"BT {color} rg /{font} {size} Tf {x} {y} Td <{encoded.hex()}> Tj ET"


def _content(label, page, number, count):
    accent = "0.03 0.36 0.40"
    muted = "0.28 0.36 0.45"
    lines = [
        f"{accent} rg 0 392 640 8 re f",
        _text(36, 353, 16, "电力云平台", accent),
        _text(540, 353, 16, "虚构样例", accent),
        _text(36, 305, 27, f"{label}／{page['heading']}"),
        "0.94 0.96 0.97 rg 36 80 136 196 re f",
    ]
    for index, (key, value) in enumerate(page["fields"]):
        y = 276 - 49 * index
        lines.extend([
            f"0.84 0.88 0.91 rg 36 {y} 568 1 re f",
            _text(54, y - 31, 16, key, muted),
            _text(192, y - 31, 17, value),
        ])
    lines.extend([
        "0.84 0.88 0.91 rg 36 80 568 1 re f",
        _text(36, 34, 15, "仅供档案演示，禁止用于现场作业。", muted),
        _text(556, 34, 16, f"{number} / {count}", accent),
    ])
    return ("\n".join(lines) + "\n").encode("ascii")


def render_pdf(label, pages, selected=None):
    """生成整份附件，也可仅输出选中页并保留原页码。"""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"",  # 页树在所有页面编号确定后填入。
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light "
        b"/Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>",
        b"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light "
        b"/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> "
        b"/FontDescriptor 6 0 R /DW 1000 >>",
        b"<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 "
        b"/FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 "
        b"/CapHeight 700 /StemV 80 >>",
    ]
    kids = []
    for number, page in enumerate(pages, 1):
        if selected is not None and number != selected:
            continue
        content = _content(label, page, number, len(pages))
        page_id = len(objects) + 1
        kids.append(f"{page_id} 0 R")
        objects.append((
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 400] "
            "/Resources << /Font << /Latin 3 0 R /Han 4 0 R >> >> "
            f"/Contents {page_id + 1} 0 R >>"
        ).encode("ascii"))
        objects.append(f"<< /Length {len(content)} >>\nstream\n".encode("ascii")
                       + content + b"endstream")
    objects[1] = (f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>"
                  .encode("ascii"))

    data = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data.extend(f"{index} 0 obj\n".encode("ascii") + obj + b"\nendobj\n")
    xref = len(data)
    size = len(objects) + 1
    data.extend(f"xref\n0 {size}\n0000000000 65535 f \n".encode("ascii"))
    for offset in offsets:
        data.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    data.extend((f"trailer\n<< /Size {size} /Root 1 0 R >>\n"
                 f"startxref\n{xref}\n%%EOF\n").encode("ascii"))
    return bytes(data)
