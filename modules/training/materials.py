"""按已保存的培训字段生成虚构示意图和摘要。不接收文件、路径或外部资源。"""
from base64 import b64encode
from html import escape

from modules.tickets.pdf import render_pdf

WORK_STATUS = {"processing": "处理中", "completed": "已完成"}


def _image(item):
    count = item["attendees"]
    heading = "签到与评估阶段" + (" · 已终止后续填报" if item.get("terminated") else "")
    steps = (("课程登记", item["date"], True), ("人员签到", f"{count} 人次" if count else "待签到", count),
             ("效果评估", "已记录" if item["assessment"] else "待填写", item["assessment"]))
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="840" height="220" viewBox="0 0 840 220">',
             '<rect width="840" height="220" rx="16" fill="#102d46"/>',
             '<g font-family="sans-serif" fill="#f1f9ff">',
             f'<text x="32" y="43" font-size="22" font-weight="600">{heading}</text>',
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


def _sheets(item):
    # 每页四行。按中文全角宽度预留余量，长字段接续到下一行或下一页。
    stages = {"planned": "待签到", "held": "待评估", "evaluated": "已评估"}
    sections = [
        ("课程登记", [("培训项目", item["title"]),
                    ("培训日期", f'{item["date"]} / {item["stationId"]} V{item["version"]}'),
                    ("项目部", item["project"]), ("负责人", item["owner"])]),
        ("签到与评估", [("工作进度", WORK_STATUS.get(item.get("workStatus"), "未登记")),
                     ("签到人数", f'{item["attendees"]} 人（{stages[item["status"]]}）'),
                     ("培训内容", item["content"]), ("效果评估", item["assessment"] or "待填写")]),
    ]
    event = item.get("termination")
    if event:
        sections.append(("已终止后续填报", [
            ("培训号", event["recordId"]), ("原版与终止版", f'V{event["beforeVersion"]} → V{event["version"]}'),
            ("办理岗位", "运行员" if event["role"] == "operator" else event["role"]),
            ("终止时间", event["at"]), ("终止原因", event["reason"]),
        ]))
    pages = []
    for heading, entries in sections:
        fields = []
        for key, value in entries:
            text = " ".join(value.split())
            count = max(1, (len(text) + 22) // 23)
            for index in range(count):
                label = key if not index else f"{key} {index + 1}"
                fields.append((label, text[index * len(text) // count:(index + 1) * len(text) // count]))
        for start in range(0, len(fields), 4):
            pages.append(dict(heading=heading + ("（续）" if start else ""), fields=fields[start:start + 4]))
    return pages


def materials(item):
    """旧客户端仍可直接解码整份附件。新客户端在同一版本中逐页切换。"""
    stem = f'training-{item["id"]}-v{item["version"]}'
    pages = _sheets(item)
    pdf = render_pdf("安全培训", pages)
    previews = [
        dict(page=number, **sheet,
             pdfBase64=b64encode(render_pdf("安全培训", pages, selected=number)).decode("ascii"))
        for number, sheet in enumerate(pages, 1)
    ]
    return [
        dict(name=stem + ".svg", mime="image/svg+xml", base64=b64encode(_image(item)).decode("ascii")),
        dict(name=stem + ".pdf", mime="application/pdf", base64=b64encode(pdf).decode("ascii"),
             pageCount=len(pages), pages=previews),
    ]
