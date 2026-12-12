"""按已保存的培训字段生成虚构示意图和摘要。不接收文件、路径或外部资源。"""
from base64 import b64encode
from html import escape
from textwrap import wrap


def _image(item):
    count = item["attendees"]
    steps = (("课程登记", item["date"], True), ("人员签到", f"{count} 人次" if count else "待签到", count),
             ("效果评估", "已记录" if item["assessment"] else "待填写", item["assessment"]))
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="840" height="220" viewBox="0 0 840 220">',
             '<rect width="840" height="220" rx="16" fill="#102d46"/>',
             '<g font-family="sans-serif" fill="#f1f9ff">',
             '<text x="32" y="43" font-size="22" font-weight="600">培训进度</text>',
             f'<text x="808" y="42" text-anchor="end" font-size="18" fill="#bed5ea">'
             f'虚构样例 · {escape(item["stationId"])} · V{item["version"]}</text>',
             '<path d="M150 93 H690" stroke="#40617c" stroke-width="3"/>']
    for index, (title, caption, done) in enumerate(steps):
        x = 150 + 270 * index
        color = "#6de4c9" if done else "#9db6cc"
        parts += [f'<g transform="translate({x} 93)" text-anchor="middle">',
                  f'<circle r="21" fill="#102d46" stroke="{color}" stroke-width="3"/>',
                  '<path d="M-9 0 L-2 7 L10 -7" stroke="#6de4c9" fill="none" stroke-width="4"/>'
                  if done else '<circle r="5" fill="#9db6cc"/>',
                  f'<text y="54" font-size="22">{title}</text>',
                  f'<text y="86" fill="{color}" font-size="20">{caption}</text></g>']
    parts.append("</g></svg>")
    return "".join(parts).encode("utf-8")


def _pdf(item):
    # 单页 PDF。所有可变文本写入十六进制字串，不拼入 PDF 操作符。
    commands = ["0.97 0.98 1 rg 0 0 600 482 re f", "0.06 0.18 0.28 rg 0 394 600 88 re f",
                "0.10 0.65 0.55 rg 32 394 72 4 re f", "1 1 1 rg 32 58 536 217 re f"]

    def text(x, y, size, value, color="0.08 0.20 0.31"):
        encoded = value.encode("utf-16-be").hex()
        commands.append(f"{color} rg BT /F1 {size} Tf {x} {y} Td <{encoded}> Tj ET")

    def clip(value, limit):
        return value if len(value) <= limit else value[:limit - 1] + "…"

    muted = "0.28 0.39 0.50"
    accent = "0.03 0.44 0.39"
    text(33, 448, 12, "电力云平台    /    安全培训", "0.68 0.89 0.91")
    text(33, 415, 20, "月度培训记录摘要", "1 1 1")
    text(483, 418, 12, "虚构样例", "0.68 0.89 0.91")
    text(33, 353, 17, clip(item["title"], 30))
    text(33, 321, 12, "培训日期   " + item["date"], muted)
    text(302, 321, 12, "项目部   " + clip(item["project"], 16), muted)
    text(33, 296, 12, "负责人   " + clip(item["owner"], 15), muted)
    text(302, 296, 12, "签到人数   " + str(item["attendees"]), muted)
    text(49, 246, 13, "培训内容", accent)
    lines = wrap(" ".join(item["content"].split()), 40)
    for index, line in enumerate(lines[:4]):
        text(49, 222 - index * 20, 12, line + ("…" if index == 3 and len(lines) > 4 else ""))
    text(49, 125, 13, "效果评估", accent)
    text(49, 98, 12, clip(" ".join(item["assessment"].split()), 40) or "待填写")
    text(33, 27, 10, f'{item["stationId"]}    /    V{item["version"]}    仅供演示，完整内容见培训详情', muted)
    text(520, 27, 10, "1 / 1", muted)
    stream = "\n".join(commands)
    objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 482] "
        "/Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>",
        "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H "
        "/DescendantFonts [5 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light "
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> >>",
        f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream",
    ]
    output = bytearray(b"%PDF-1.4\n")
    offsets = ["0000000000 65535 f "]
    for index, obj in enumerate(objects, 1):
        offsets.append(f"{len(output):010} 00000 n ")
        output.extend(f"{index} 0 obj\n{obj}\nendobj\n".encode("ascii"))
    start = len(output)
    output.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    output.extend("\n".join(offsets).encode("ascii"))
    output.extend(f"\ntrailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode("ascii"))
    return bytes(output)


def materials(item):
    return [dict(name=f'training-{item["id"]}-v{item["version"]}.{suffix}', mime=mime,
                 base64=b64encode(content).decode("ascii"))
            for suffix, mime, content in (("svg", "image/svg+xml", _image(item)),
                                          ("pdf", "application/pdf", _pdf(item)))]
