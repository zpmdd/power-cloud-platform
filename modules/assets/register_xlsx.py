"""虚构设备台账的七列工作簿，只读写单表纯值，业务校验仍由原登记流程处理。"""

import io
import re
import zlib
from datetime import date
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
from zipfile import BadZipFile, ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

from domain import Problem, check


_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PKG = "http://schemas.openxmlformats.org/package/2006"
_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml."
_X = "{" + _MAIN + "}"
_LIMIT = 256 * 1024
_EXPANDED = 2 * 1024 * 1024
_COLUMNS = "ABCDEFG"
_HEADER_ERROR = "第 1 行表头不符，请保留样表七列的名称和顺序"
_BAD_FILE = "请使用完整、未加密的 .xlsx 设备台账样表"
_PLAIN = "请只保留一个可见的纯值工作表，去掉公式、合并、外部引用和宏"
_INVALID = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def _styles():
    # 两种底色共用列格式，设备号加深，版本与日期居中，长文本自动折行。
    formats = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
               '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" '
               'applyAlignment="1" applyFont="1" applyFill="1" applyBorder="1">'
               '<alignment horizontal="center" vertical="center"/></xf>']
    for fill in (0, 3):
        for font, number, align in ((2, 49, "left"), (0, 1, "center"), (0, 49, "left"), (0, 49, "center")):
            formats.append(
                f'<xf numFmtId="{number}" fontId="{font}" fillId="{fill}" borderId="2" xfId="0" '
                'applyNumberFormat="1" applyAlignment="1" applyFont="1" applyFill="1" applyBorder="1">'
                f'<alignment horizontal="{align}" indent="{int(align == "left")}" vertical="center" wrapText="1"/></xf>')
    return f"""<styleSheet xmlns="{_MAIN}">
      <fonts count="3">
        <font><sz val="11"/><color rgb="FF223E50"/><name val="Calibri"/></font>
        <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
        <font><b/><sz val="11"/><color rgb="FF056960"/><name val="Calibri"/></font>
      </fonts>
      <fills count="4">
        <fill><patternFill patternType="none"/></fill>
        <fill><patternFill patternType="gray125"/></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FF163C52"/></patternFill></fill>
        <fill><patternFill patternType="solid"><fgColor rgb="FFF0F7F8"/></patternFill></fill>
      </fills>
      <borders count="3"><border/>
        <border><bottom style="medium"><color rgb="FF19AD9B"/></bottom></border>
        <border><bottom style="thin"><color rgb="FFDDE9ED"/></bottom></border>
      </borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="{len(formats)}">{''.join(formats)}</cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>"""


def _row(line, values):
    check(len(values) == 7, 400, f"第 {line} 行应有七列")
    cells = []
    for col, style, value in zip(_COLUMNS, (2, 3, 4, 5, 5, 4, 4), values):
        ref = f"{col}{line}"
        style = 1 if line == 1 else style + 4 * (line % 2)
        if line > 1 and col == "B":
            check(type(value) is int and 0 < value < 10**18, 400, f"第 {line} 行 B 列版本须为正整数")
            # Excel 数值只有 15 位有效数字，长版本直接写文本。
            if value < 10**15:
                cells.append(f'<c r="{ref}" s="{style}" t="n"><v>{value}</v></c>')
                continue
            style += 1
            value = str(value)
        text = "" if value is None else value
        check(isinstance(text, str) and len(text) <= 32767 and not _INVALID.search(text),
              400, f"第 {line} 行 {col} 列含无效文字或过长")
        text = re.sub(r"_(?=x[0-9a-fA-F]{4}_)", "_x005F_", escape(text)).replace("\r", "&#13;")
        cells.append(f'<c r="{ref}" s="{style}" t="inlineStr"><is><t xml:space="preserve">{text}</t></is></c>')
    height = ' ht="32" customHeight="1"' if line == 1 else ""
    return f'<row r="{line}"{height}>{"".join(cells)}</row>'


def write(header, rows) -> bytes:
    """按调用方传入的列与设备顺序生成内存工作簿。"""
    body = [_row(1, tuple(header))]
    size = 0
    for line, row in enumerate(rows, 2):
        check(line <= 101, 400, "每次最多导出 100 行设备资料")
        body.append(_row(line, tuple(row)))
        size += len(body[-1].encode())
        check(size <= _EXPANDED, 400, "样表解压后过大，请减少内容")
    check(len(body) > 1, 400, "样表中没有设备资料")
    columns = "".join(f'<col min="{i}" max="{i}" width="{w}" customWidth="1"/>'
                      for i, w in enumerate((18, 10, 25, 17, 17, 32, 48), 1))
    files = {
        "[Content_Types].xml": f"""<Types xmlns="{_PKG}/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Default Extension="xml" ContentType="application/xml"/>
          <Override PartName="/xl/workbook.xml" ContentType="{_MIME}sheet.main+xml"/>
          <Override PartName="/xl/styles.xml" ContentType="{_MIME}styles+xml"/>
          <Override PartName="/xl/worksheets/sheet1.xml" ContentType="{_MIME}worksheet+xml"/>
        </Types>""",
        "_rels/.rels": f"""<Relationships xmlns="{_PKG}/relationships">
          <Relationship Id="rId1" Type="{_REL}/officeDocument" Target="xl/workbook.xml"/>
        </Relationships>""",
        "xl/workbook.xml": f"""<workbook xmlns="{_MAIN}" xmlns:r="{_REL}">
          <sheets><sheet name="设备台账（虚构）" sheetId="1" state="visible" r:id="rId1"/></sheets>
        </workbook>""",
        "xl/_rels/workbook.xml.rels": f"""<Relationships xmlns="{_PKG}/relationships">
          <Relationship Id="rId1" Type="{_REL}/worksheet" Target="worksheets/sheet1.xml"/>
          <Relationship Id="rId2" Type="{_REL}/styles" Target="styles.xml"/>
        </Relationships>""",
        "xl/styles.xml": _styles(),
        "xl/worksheets/sheet1.xml": f"""<worksheet xmlns="{_MAIN}">
          <sheetPr><tabColor rgb="FF078477"/><pageSetUpPr fitToPage="1"/></sheetPr>
          <dimension ref="A1:G{len(body)}"/>
          <sheetViews><sheetView showGridLines="0" workbookViewId="0">
            <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
            <selection pane="bottomLeft" activeCell="A2" sqref="A2"/>
          </sheetView></sheetViews>
          <sheetFormatPr defaultRowHeight="25"/>
          <cols>{columns}</cols><sheetData>{''.join(body)}</sheetData>
          <pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
          <pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/>
        </worksheet>""",
    }
    check(sum(len(part.encode()) for part in files.values()) <= _EXPANDED, 400, "样表解压后过大，请减少内容")
    out = io.BytesIO()
    with ZipFile(out, "w") as archive:
        for name, xml in files.items():
            archive.writestr(ZipInfo(name), xml.encode(), compress_type=ZIP_DEFLATED)
    check(out.tell() <= _LIMIT, 400, "工作簿不能超过 256 KiB")
    return out.getvalue()


def _parts(raw):
    # 只在内存中处理纯值工作簿的已知部件。先约束整个压缩包，再逐件校验。
    check(isinstance(raw, bytes) and raw.startswith(b"PK\x03\x04"), 400, _BAD_FILE)
    check(len(raw) <= _LIMIT, 400, "工作簿不能超过 256 KiB")
    files = {}
    with ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        check(len(entries) <= 64 and sum(e.file_size for e in entries) <= _EXPANDED,
              400, "工作簿部件过多或解压后超过 2 MiB，请使用原七列样表")
        for entry in entries:
            if entry.is_dir():
                continue
            name = entry.filename
            check(name == entry.orig_filename and name not in files and not entry.flag_bits & 1
                  and entry.compress_type in (ZIP_STORED, ZIP_DEFLATED), 400, _BAD_FILE)
            check(name in ("[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels",
                           "xl/styles.xml", "xl/sharedStrings.xml", "docProps/app.xml", "docProps/core.xml",
                           "docProps/custom.xml") or re.fullmatch(r"xl/(worksheets/sheet|theme/theme)[0-9]+\.xml", name),
                  400, _PLAIN)
            xml = archive.read(entry).decode("utf-8-sig")
            check("\x00" not in xml and "<!DOCTYPE" not in xml and "<!ENTITY" not in xml
                  and xml.count("<") <= 30000, 400, _BAD_FILE)
            files[name] = ET.fromstring(xml)
    return files


def _links(files, name, folder):
    root = files[name]
    ns = "{" + _PKG + "/relationships}"
    check(root.tag == ns + "Relationships", 400, _BAD_FILE)
    links = {}
    for rel in root:
        key, href = rel.get("Id"), rel.get("Target", "")
        path = href[1:] if href.startswith("/") else folder + href
        check(rel.tag == ns + "Relationship" and key and key not in links
              and rel.get("TargetMode", "Internal") == "Internal" and path in files, 400, _PLAIN)
        links[key] = (rel.get("Type"), path)
    return links


def _sheet(files):
    types = files["[Content_Types].xml"]
    check(types.tag == "{" + _PKG + "/content-types}Types"
          and [t.get("ContentType") for t in types if t.get("PartName") == "/xl/workbook.xml"]
          == [_MIME + "sheet.main+xml"], 400, _PLAIN)
    root = _links(files, "_rels/.rels", "")
    check((_REL + "/officeDocument", "xl/workbook.xml") in root.values(), 400, _BAD_FILE)
    book = files["xl/workbook.xml"]
    sheets = book.findall(f"{_X}sheets/{_X}sheet")
    check(book.tag == _X+"workbook" and len(sheets) == 1 and sheets[0].get("state", "visible") == "visible"
          and not any(node.tag in (_X+"externalReferences", _X+"definedName") for node in book.iter()), 400, _PLAIN)
    links = _links(files, "xl/_rels/workbook.xml.rels", "xl/")
    allowed = {_REL + "/" + key for key in ("styles", "sharedStrings", "worksheet", "theme")}
    check(all(link in allowed for link, _ in links.values()), 400, _PLAIN)
    # 不使用孤立的样式或文本表去解释数值和共享索引。
    for part in ("styles", "sharedStrings"):
        target = "xl/" + part + ".xml"
        targets = [p for link, p in links.values() if link == _REL + "/" + part]
        check(targets == ([target] if target in files else []), 400, _BAD_FILE)
    kind, path = links.get(sheets[0].get("{" + _REL + "}id"), (None, None))
    check(kind == _REL + "/worksheet" and [k for k in files if k.startswith("xl/worksheets/")] == [path]
          and sum(t == kind for t, _ in links.values()) == 1, 400, _PLAIN)
    sheet = files[path]
    check(sheet.tag == _X+"worksheet" and not any(node.tag in (
        _X+"mergeCells", _X+"hyperlinks", _X+"dataValidations", _X+"conditionalFormatting"
    ) for node in sheet.iter()), 400, _PLAIN)
    props = book.findall(_X+"workbookPr")
    epoch = props[0].get("date1904", "0") if props else "0"
    check(len(props) <= 1 and epoch in ("0", "1", "false", "true"), 400, "无法确认工作簿日期基准")
    return sheet, epoch in ("1", "true")


def _formats(styles):
    if styles is None:
        return ["General"]
    codes = {"0": "General", "1": "0", "14": "mm-dd-yy", "15": "d-mmm-yy",
             "22": "m/d/yy h:mm", "49": "@"}
    for fmt in styles.findall(f"{_X}numFmts/{_X}numFmt"):
        key, code = fmt.get("numFmtId"), fmt.get("formatCode")
        check(key and key not in codes and code and len(code) <= 255, 400, "工作簿数字格式不明确")
        codes[key] = code
    xfs = styles.findall(_X+"cellXfs")
    check(styles.tag == _X+"styleSheet" and len(xfs) == 1 and all(x.tag == _X+"xf" for x in xfs[0]),
          400, "工作簿单元格格式无效")
    return [codes.get(x.get("numFmtId", "0"), "") for x in xfs[0]]


def _text(node, where):
    # 只拼接正文片段，不把拼音标注当作单元格的内容。
    check(not (node.text or "").strip(), 400, where + "文字格式无法识别")
    chunks = []
    for part in node:
        check(not (part.tail or "").strip(), 400, where + "文字格式无法识别")
        if part.tag in (_X+"phoneticPr", _X+"rPh"):
            continue
        if part.tag == _X+"r":
            runs = part.findall(_X+"t")
            check(len(runs) == 1, 400, where + "文字格式无法识别")
            part = runs[0]
        check(part.tag == _X+"t" and not len(part), 400, where + "文字格式无法识别")
        chunks.append(part.text or "")
    text = re.sub(r"_x([0-9a-fA-F]{4})_", lambda m: chr(int(m[1], 16)), "".join(chunks))
    check(len(text) <= 32767 and not _INVALID.search(text), 400, where + "含无效文字或过长")
    return text


def _number(value, fmt, column, epoch1904, where):
    # 不对已由表格软件舍入的长数值猜测原文，不把普通整数当作日期。
    integer = re.fullmatch(r"([0-9]{1,15})(?:\.0+)?", value)
    if column == "B":
        check(integer and int(integer[1]) > 0 and fmt.lower() in ("general", "0", "@"),
              400, where + "请填写正整数版本，超过 15 位请用文本")
        return str(int(integer[1]))
    if column == "C":
        check(integer and re.fullmatch(r"0{2,64}", fmt), 400,
              where + "数值无法确认前导零，请将资产编号设为文本后重新输入完整编号")
        return integer[1].zfill(len(fmt))
    if column in "DE":
        note = where + "日期无法确认，请改用 YYYY-MM-DD 文本"
        # 只允许转义分隔符，格式里的 "yyyy-mm-dd" 整段引号代表固定文字。
        fmt = re.sub(r"^\[\$-[\w-]+\]", "", fmt.lower())
        fmt = re.sub(r'"[-/. 年月日]+"|\\?[-/. 年月日]', "", fmt)
        check(integer and re.fullmatch(r"(?:y{2,4}m{1,4}d{1,2}|d{1,2}m{1,4}y{2,4}|m{1,4}d{1,2}y{2,4})"
                                        r"(?:h{1,2}:mm(?::ss)?)?", fmt), 400, note)
        days = int(integer[1])
        # Excel 1900 系统虚构了 2 月 29 日，序号 60 没有对应公历日期。
        check(epoch1904 or days not in (0, 60), 400, note)
        start = date(1904, 1, 1) if epoch1904 else date(1899, 12, 31 if days < 60 else 30)
        check(days <= (date.max - start).days, 400, note)
        return date.fromordinal(start.toordinal() + days).isoformat()
    raise Problem(400, where + "请改用文本并核对原值")


def _cell(cell, column, where, shared, formats, epoch1904):
    kind = cell.get("t", "n")
    style = cell.get("s", "0")
    check(re.fullmatch(r"[0-9]{1,6}", style) and int(style) < len(formats), 400, where + "单元格样式无效")
    check(cell.find(_X+"f") is None, 400, where + "含公式，请粘贴为纯值")
    check(kind in ("n", "s", "inlineStr", "d"), 400, where + "仅支持文本、整数版本和明确的日期")
    tag = _X + ("is" if kind == "inlineStr" else "v")
    check(not (cell.text or "").strip() and len(cell) <= 1
          and all(child.tag == tag and not (child.tail or "").strip() for child in cell),
          400, where + "单元格内容无法识别")
    if kind == "inlineStr":
        return _text(cell[0], where) if len(cell) else ""
    check(not len(cell) or not len(cell[0]), 400, where + "单元格内容无法识别")
    value = cell.findtext(tag, "")
    if kind == "s":
        check(re.fullmatch(r"[0-9]{1,6}", value) and int(value) < len(shared), 400, where + "共享文本序号无效")
        return shared[int(value)]
    if kind == "d":
        check(column in "DE" and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}(?:T00:00:00(?:\.0+)?)?", value),
              400, where + "请使用 YYYY-MM-DD 文本日期")
        return value[:10]
    return _number(value, formats[int(style)], column, epoch1904, where) if value else ""


def read(raw, header) -> list[tuple[int, list[str]]]:
    """返回原工作表行号和七列原值，跳过空白行，不重排行号。"""
    try:
        files = _parts(raw)
        sheet, epoch1904 = _sheet(files)
    except (BadZipFile, ET.ParseError, ValueError, LookupError, RuntimeError, EOFError, zlib.error, OSError):
        raise Problem(400, _BAD_FILE) from None
    formats = _formats(files.get("xl/styles.xml"))
    shared = []
    if "xl/sharedStrings.xml" in files:
        strings = files["xl/sharedStrings.xml"]
        check(strings.tag == _X+"sst", 400, "共享文本表无效")
        for item in strings:
            check(item.tag == _X+"si", 400, "共享文本表无效")
            shared.append(_text(item, "共享文本"))
    data = sheet.findall(_X+"sheetData")
    check(len(data) == 1, 400, "工作表数据区无效")
    previous, result = 0, []
    for row in data[0]:
        ref = row.get("r", "")
        check(row.tag == _X+"row" and re.fullmatch(r"[1-9][0-9]{0,6}", ref)
              and previous < int(ref) <= 1048576, 400, "工作表行号缺失、重复或顺序错误")
        line = int(ref)
        check(previous or line == 1, 400, _HEADER_ERROR)
        previous = line
        cells = [""] * 7
        seen = set()
        for cell in row:
            address = cell.get("r", "")
            check(cell.tag == _X+"c" and re.fullmatch(r"[A-G]" + ref, address) and address not in seen,
                  400, f"第 {line} 行含多余列、重复或错位单元格，请仅保留 A 至 G 列")
            seen.add(address)
            col = address[0]
            where = f"第 {line} 行 {col} 列"
            text = _cell(cell, col, where, shared, formats, epoch1904)
            cells[_COLUMNS.index(col)] = text if line == 1 else text.strip()
        if line == 1:
            check(cells == list(header), 400, _HEADER_ERROR)
        elif any(cells):
            check(len(result) < 100, 400, f"第 {line} 行超出限制，每次最多导入 100 行设备资料")
            result.append((line, cells))
    check(previous, 400, _HEADER_ERROR)
    check(result, 400, "样表中没有设备资料")
    return result
