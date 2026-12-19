"""把同一读事务内的报告和已核验原图装入自包含的离线包。"""
import csv
from hashlib import sha256
from html import escape
from io import BytesIO, StringIO
import unicodedata
from zipfile import ZIP_DEFLATED, ZipFile

from modules.imagery import records, rules

MAX_CASES = 8
MAX_BYTES = 16 * 1024 * 1024
MAX_STEPS = 256

STATUS = dict(pending="待初判", interpreted="待复检图", paired="待比对", submitted="待复核",
              returned="待更正", approved="已复核")
DEFECT = dict(reported="待消缺", submitted="待审核", returned="已退回", archived="已归档", none="未建单")
FINDING = dict(clear="正常", abnormal="异常", unknown="未判读")
ROLE = dict(operator="运行员", reviewer="审核员")
ACTION = {"capture": "首批登记", "interpret": "初判", "recapture": "复检登记", "compare": "复检比对",
          "return": "退回", "approve": "复核通过", "report": "建立工单", "start": "开始处理",
          "progress": "处理进展", "submit": "提交消缺", "archive": "归档"}
FILTERS = dict(taskId="任务", deviceId="设备", caseId="影像单", startMonth="首批起月", endMonth="首批止月",
               status="影像状态", finding="复检意见", defectStatus="工单状态")


def limit(items):
    if not items:
        return 409, "没有符合条件的影像单，无法导出"
    if len(items) > MAX_CASES:
        return 413, "一次最多导出 8 单，请按任务、设备或影像单缩小范围"
    if any(not item["recaptureTaskId"] for item in items):
        return 409, "所选影像尚缺复检批，请补齐两批原图或缩小范围"
    steps = sum(len(i["history"]) + (len(i["defect"]["history"]) if i["defect"] else 0) for i in items)
    size = sum(s[k]["size"] for i in items for s in i["history"] if s["action"] in rules.CAPTURES
               for k in rules.CHANNELS)
    if steps > MAX_STEPS or size > MAX_BYTES:
        return 413, "报告超过 256 步或原图超过 16 MiB，请缩小范围"
    return None, None


def _cell(value):
    if not isinstance(value, str):
        return value
    text = value.replace("\0", "")
    for ch in unicodedata.normalize("NFKC", text):
        if ch.isspace() or unicodedata.category(ch) in ("Cc", "Cf"):
            continue
        if ch in "=+-@":
            return "'" + text
        break
    return text


def _h(value):
    return escape(str(value)) if value is not None and value != "" else "—"


def _table(headers, rows):
    head = "".join(f"<th scope=col>{_h(v)}</th>" for v in headers)
    body = "".join("<tr>" + "".join(f"<td>{_h(v)}</td>" for v in row) + "</tr>" for row in rows)
    return f"<div class=scroll><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>"


_HEADER = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>虚构航巡报告</title>
<style>
body{max-width:1040px;margin:auto;padding:1.5rem;color:#173340;font:16px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}
h1,h2{color:#075b58;line-height:1.3}h2{border-top:3px solid #16857c;padding-top:1rem}
p,td{white-space:pre-wrap}small,figcaption{display:block;font-size:.85rem;color:#415769}
.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:.9rem}
td,th{text-align:left;vertical-align:top;border-bottom:1px solid #c5d5da;padding:.45rem}th{background:#edf5f4;white-space:nowrap}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:1rem}figure{margin:0;min-width:0}img{width:100%;max-height:26rem;object-fit:contain;background:#f1f5f6}
@media(max-width:640px){.pair{grid-template-columns:1fr}}@media print{article{break-before:page}figure,tr{break-inside:avoid}.scroll{overflow:visible}th{white-space:normal}}
</style></head><body><h1>虚构航巡报告</h1>"""


def _overview(report):
    summary = report["summary"]
    choices = {"status": STATUS, "finding": FINDING, "defectStatus": DEFECT}
    filters = " · ".join(f"{FILTERS[k]} {_h(choices.get(k, {}).get(v, v))}"
                         for k, v in sorted(report["filters"].items()))
    yield f'<p>电站 {_h(report["stationId"])} · {filters or "全部登记"}</p><p>{_h(report["notice"])}</p>'
    yield f'<small>快照 {_h(report["snapshot"])}</small>'
    yield (f'<p>任务关联 {summary["coveredTasks"]}/{summary["completedTasks"]} · '
           f'设备登记 {summary["coveredDevices"]}/{summary["availableDevices"]} · '
           f'影像单 {summary["total"]} · 两批齐备 {summary["paired"]} · 复核通过 {summary["approved"]} · '
           f'退回 {summary["returns"]} 次 · 关联工单 {summary["defects"]} · 已归档 {summary["archived"]}</p>')
    for label, field, names in (("影像流程", "byStatus", STATUS), ("初判", "byInitial", FINDING),
                                ("最近复检", "byFinding", FINDING), ("工单", "byDefectStatus", DEFECT)):
        counts = " · ".join(f"{name} {summary[field][key]}" for key, name in names.items())
        yield f"<div><b>{label}</b>　{counts}</div>"
    if summary["byCategory"]:
        yield _table(["报缺类别编号", "报缺时名称", "工单量"],
                     ((c["categoryId"], c["categoryName"], c["count"]) for c in summary["byCategory"]))
    yield "<h3>按首批登记月统计</h3><p>东八区，按当前处理状态列示。跨任务复检在总计中只算一单。</p>"
    yield _table(["首批月", "任务", "设备", "影像单", "已复核", "最近复检异常", "工单", "已归档"],
                 ((p["month"], p["coveredTasks"], p["coveredDevices"], p["total"], p["approved"],
                   p["byFinding"]["abnormal"], p["defects"], p["archived"]) for p in report["periods"]))
    yield "<small>下列标记为图内横、纵位置，左上角为 (0, 0)，右下角为 (1000, 1000)。复检意见以最后一次比对为准，退回后仍需更正。</small>"


_COLUMNS = {
    "stationId": "电站编号（虚构）", "snapshot": "报告快照", "caseId": "影像单号",
    "deviceId": "设备编号", "deviceName": "设备名称", "taskId": "首批任务号", "recaptureId": "复检任务号",
    "status": "影像单当前状态", "defectId": "缺陷单号", "defectStatus": "工单当前状态",
    "kind": "记录类型", "version": "版本", "action": "动作", "role": "角色", "at": "时间（东八区）",
    "progress": "处理状态", "note": "说明", "finding": "判读", "x": "横向标记", "y": "纵向标记",
    "categoryId": "类别编号", "categoryName": "类别名称", "categoryVersion": "类别版本",
    "tag": "图件标号", "channel": "图种", "batchTask": "批次任务号", "taskCode": "任务编码", "taskName": "任务名称",
    "planId": "计划编号", "planVersion": "计划版本", "plannedDate": "计划日期",
    "templateId": "模板编号", "templateVersion": "模板版本", "deviceOrder": "任务设备次序",
    "photoId": "原图编号", "filename": "原文件名", "mime": "格式", "size": "字节数", "sha256": "SHA-256", "path": "包内路径",
}


def _case(db, item, number, device, tasks, save, writer, report):
    linked = item["defect"]
    state = DEFECT[linked["status"] if linked else "none"]
    common = dict(stationId=report["stationId"], snapshot=report["snapshot"], caseId=item["id"],
                  deviceId=device["id"], deviceName=device["name"], taskId=item["taskId"],
                  recaptureId=item["recaptureTaskId"], status=STATUS[item["status"]],
                  defectId=item["defectId"], defectStatus=state)

    def row(kind, event, **fields):
        version, action, role, at = event
        cells = dict(common, kind=kind, version=version, action=action, role=role, at=at, **fields)
        writer.writerow({k: _cell(v) for k, v in cells.items()})

    yield f'<article><h2>{number:03} · {_h(device["name"])} · {STATUS[item["status"]]}</h2>'
    yield (f'<p>设备 {_h(device["id"])} · 影像单 {_h(item["id"])} · V{item["version"]} · '
           f'退回 {item["returnCount"]} 次 · {state}</p>')
    events = []
    tags = []
    correction = False
    for step in item["history"]:
        action = step["action"]
        label = "更正比对" if action == "compare" and correction else ACTION[action]
        correction = action == "return"
        event = (step["version"], label, ROLE[step["role"]], step["at"])
        if action in rules.CAPTURES:
            task = tasks[step["taskId"]]
            yield f'<h3>{label} · {_h(task["code"])} · {_h(task["name"])}</h3>'
            planned = {}
            if "deviceIds" in task:
                planned = {k: task[k] for k in ("planId", "planVersion", "plannedDate", "templateId", "templateVersion")}
                planned["deviceOrder"] = " → ".join(task["deviceIds"])
                yield (f'<p>计划 {_h(task["planId"])} · V{task["planVersion"]} · {_h(task["plannedDate"])}<br>'
                       f'设备次序模板 {_h(task["templateName"])} · {_h(task["templateId"])} · V{task["templateVersion"]}<br>'
                       f'登记时设备次序　{_h(planned["deviceOrder"])}</p>')
            yield (f'<small>任务 {_h(task["id"])} · V{task["version"]} · 机巢 {_h(task["nestId"])} · '
                   f'无人机 {_h(task["droneId"])}</small><p>完成说明　{_h(task["note"])}\n'
                   f'任务处置　{_h(task["reviewNote"])}</p><div class=pair>')
            tags = []
            for index, (channel, kind) in enumerate((("visible", "可见光"), ("thermal", "红外")), 1):
                ref = step[channel]
                _, mime, content = records.original(db, item, ref["id"])
                tag = f'{number:03}-{index if action == "capture" else index+2}'
                path = "images/" + tag + (".png" if mime == "image/png" else ".jpg")
                save(path, content)
                tags.append(tag)
                row("原图", event, tag=tag, channel=kind, batchTask=task["id"], taskCode=task["code"],
                    taskName=task["name"], photoId=ref["id"], filename=ref["name"], mime=mime,
                    size=len(content), path=path, sha256=ref["sha256"], **planned)
                yield (f'<figure><img src="{path}" alt="图 {tag} {kind}"><figcaption>图 {tag} · {kind} · '
                       f'{_h(ref["name"])} · {len(content)} 字节<br>原图 {_h(ref["id"])}<br>'
                       f'SHA-256 {_h(ref["sha256"])}</figcaption></figure>')
            yield "</div>"
            events.append((*event, "、".join(tags), None, None, None, task["code"]))
        else:
            finding = FINDING.get(step.get("finding"))
            mark = f'({step["x"]}, {step["y"]})' if finding else None
            category = None
            if "categoryId" in step:
                category = f'{step["categoryName"]} · {step["categoryId"]} V{step["categoryVersion"]}'
            pair = "、".join(tags)
            events.append((*event, pair, finding, mark, category, step["note"]))
            row("判读", event, tag=pair, note=step["note"], finding=finding, x=step.get("x"),
                y=step.get("y"), categoryId=step.get("categoryId"), categoryName=step.get("categoryName"),
                categoryVersion=step.get("categoryVersion"))
    yield "<h3>登记与判读经过</h3>"
    yield _table(["版本", "步骤", "角色", "时间", "图件", "意见", "标记", "类别", "任务编码或说明"], events)
    if linked:
        yield (f'<h3>关联工单 · {state}</h3><p>{_h(linked["id"])} · V{linked["version"]} · '
               f'{_h(linked["categoryName"])} · {_h(linked["categoryId"])}\n'
               f'最近提交结果　{_h(linked["result"])}</p>')
        events = []
        for step in linked["history"]:
            event = (step["version"], ACTION[step["action"]], ROLE[step["role"]], step["at"],
                     DEFECT[step["status"]], step["note"])
            events.append(event)
            row("工单", event[:4], tag="、".join(tags), categoryId=linked["categoryId"],
                categoryName=linked["categoryName"], progress=event[4], note=step["note"])
        yield _table(["版本", "动作", "角色", "时间", "处理状态", "说明"], events)
    else:
        yield "<p>未关联缺陷单。</p>"
    yield "</article>"


def build(db, report):
    tasks = {t["id"]: t for t in report["tasks"]}
    equipment = {d["id"]: d for d in report["devices"]}
    output, text = BytesIO(), StringIO(newline="")
    writer = csv.DictWriter(text, fieldnames=_COLUMNS, quoting=csv.QUOTE_ALL)
    writer.writerow(_COLUMNS)
    html = [_HEADER, *_overview(report)]
    checksums = []
    with ZipFile(output, "w") as package:
        # 使用完整快照作为固定长度的 ZIP 注释，下载端无需解压图件即可核对。
        package.comment = report["snapshot"].encode("ascii")

        def save(path, data, compression=None):
            package.writestr(path, data, compress_type=compression)
            checksums.append(f"{sha256(data).hexdigest()}  {path}\n")

        for number, item in enumerate(report["items"], 1):
            html.extend(_case(db, item, number, equipment[item["deviceId"]], tasks, save, writer, report))
        html.append("</body></html>")
        save("index.html", "".join(html).encode(), ZIP_DEFLATED)
        save("details.csv", text.getvalue().encode("utf-8-sig"), ZIP_DEFLATED)
        package.writestr("checksums.sha256", "".join(checksums))
    return "survey-report.zip", "application/zip", output.getvalue()
