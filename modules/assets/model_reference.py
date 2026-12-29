"""只读虚构样本。独立于设备登记、采购业务及型号启停设置。"""

from base64 import b64encode

from modules.tickets.pdf import render_pdf


# 复合值不写进原数值型 parameters，单位缺省时保留空白。
_INVERTER = (
    ("最大输入电压", 967, "V"),
    ("MPPT 路数", 8, ""),
    ("每路 MPPT 最大电流", 28, "A"),
    ("每路 MPPT 短路电流", 36, "A"),
    ("MPPT 电压范围", "220–900", "V"),
    ("输出标称电压", "三相 400", "V"),
    ("输出电压范围", "三相 340–440", "V"),
    ("额定输出频率", "50 / 60", "Hz"),
    ("额定输出功率", 100, "kW"),
    ("最大视在功率", 110, "kVA"),
    ("最大输出功率", "25 ℃ 时 110\n45 ℃ 时 100", "kW"),
    ("最大输出电流", 160, "A"),
    ("功率因数", "超前 0.9 至滞后 0.9", ""),
    ("温度范围", "−20 至 +55", "℃"),
    ("防护等级", "IP65", ""),
    ("保护等级", "I 类", ""),
    ("过电压类别", "输入侧 II 类 / 输出侧 III 类", ""),
)

# 仅标明已编制样本的型号。无资料的型号不从设备清单推算产品名称。
def model_info(code, kind):
    if (code, kind) != ("DEMO-01", "逆变器"):
        return dict(attachments=[])
    return dict(
        productName="虚构组串式变流设备", modelNote="虚构样本，仅供参数阅读演示。",
        sampleParameters=[dict(name=name, value=value, unit=unit) for name, value, unit in _INVERTER],
        attachments=[dict(id="sheet", name=f"目录基础参数节选（虚构型号 {code}）.pdf", uploadedAt=None)],
    )


def data_sheet(sid, model, parameters):
    """预览和文字共用一组参数，按需生成，不假设上传时间。"""
    fields = [(p["name"], f'{p["value"]} {p["unit"]}'.strip()) for p in parameters]
    pages = [dict(heading=model["model"], fields=fields)]
    return dict(stationId=sid, model=model["model"], id="sheet", fields=fields,
                pdfBase64=b64encode(render_pdf("目录基础参数节选", pages)).decode("ascii"))


def device_info(dev):
    # 运行记录与设备告警独立，未配置的设备不从状态、站容量或投运日期推断。
    if (dev["id"], dev["model"], dev["type"]) != ("S1-D1", "DEMO-01", "逆变器"):
        return {}
    return dict(sampleProfile=dict(
        operation="在运", purchase=dict(batch="虚构采购批次甲", supplier="虚构供应单位",
                                        date="2025-06-12", quantity=1, unit="台")))


# 部件资料按各自的型号与名称匹配，不套用主设备的厂家或数量。
_PARTS = {
    ("DEMO-PM", "功率模块"): (1, "件", "虚构电力电子厂"),
    ("DEMO-FN", "散热风扇"): (1, "台", "虚构风机厂"),
    ("DEMO-LV", "低压柜"): (1, "面", "虚构配电厂"),
    ("DEMO-TC", "温控器"): (1, "只", "虚构温控厂"),
    ("DEMO-BS", "套管"): (1, "支", "虚构绝缘器件厂"),
    ("DEMO-OT", "油温表"): (1, "只", "虚构仪表厂"),
    ("DEMO-IR", "辐照计"): (1, "只", "虚构传感器厂"),
    ("DEMO-WS", "风速仪"): (1, "套", "虚构观测设备厂"),
    ("DEMO-PU", "功率单元"): (1, "件", "虚构电力电子厂"),
    ("DEMO-CB", "控制板"): (1, "块", "虚构控制设备厂"),
}


def part_info(part):
    spec = _PARTS.get((part["model"], part["name"]))
    if spec and part["serialNumber"] == f'DEMO-{part["id"]}':
        quantity, unit, manufacturer = spec
        part.update(quantity=quantity, unit=unit, manufacturer=manufacturer)
