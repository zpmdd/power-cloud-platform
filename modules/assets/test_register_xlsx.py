"""七列虚构台账样表。仅用标准库建立不同表格软件可产生的单元格和部件。"""

import io
import re
import unittest
import warnings
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile

from domain import Problem
from modules.assets import register_xlsx as xlsx


HEADER = ("设备编号", "版本", "资产编号", "投运日期", "登记日期", "运维单位", "备注")
ROW = ("S1-D1", 1, "000027", "2024-02-29", None, "示例单位（虚构）", "第一行\n第二行")
BOOK = "xl/workbook.xml"
SHEET = "xl/worksheets/sheet1.xml"
LINKS = "xl/_rels/workbook.xml.rels"
STYLES = "xl/styles.xml"
MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def pack(files):
    out = io.BytesIO()
    with ZipFile(out, "w", ZIP_DEFLATED) as archive:
        for name, value in files.items():
            archive.writestr(name, value)
    return out.getvalue()


def unpack(raw):
    with ZipFile(io.BytesIO(raw)) as archive:
        return {name: archive.read(name).decode() for name in archive.namelist()}


class RegisterXlsxTest(unittest.TestCase):
    def setUp(self):
        self.raw = xlsx.write(HEADER, [ROW])
        self.files = unpack(self.raw)

    def replace(self, ref, xml):
        sheet, count = re.subn(f'<c r="{ref}"[^>]*>.*?</c>', xml, self.files[SHEET], flags=re.S)
        self.assertEqual(count, 1)
        return pack({**self.files, SHEET: sheet})

    def reject(self, raw, message=".+"):
        with self.assertRaisesRegex(Problem, message) as caught:
            xlsx.read(raw, HEADER)
        self.assertEqual(caught.exception.status, 400)

    def test_visible_sheet_header_frozen_widths_and_plain_cells(self):
        self.assertEqual(len(self.files), 6)
        ns = "{" + MAIN + "}"
        book = ET.fromstring(self.files[BOOK])
        self.assertEqual([s.get("name") for s in book.iter(ns+"sheet")], ["设备台账（虚构）"])
        sheet = ET.fromstring(self.files[SHEET])
        pane = sheet.find(".//" + ns+"pane")
        self.assertEqual((pane.get("state"), pane.get("topLeftCell")), ("frozen", "A2"))
        self.assertEqual(len(list(sheet.iter(ns+"col"))), 7)
        self.assertIsNone(sheet.find(".//" + ns+"f"))
        self.assertEqual([c.get("t") for c in list(sheet.iter(ns+"row"))[1]],
                         ["inlineStr", "n", "inlineStr", "inlineStr", "inlineStr", "inlineStr", "inlineStr"])
        self.assertIn('wrapText="1"', self.files[STYLES])
        self.assertEqual(xlsx.read(self.raw, HEADER), [(2, ["S1-D1", "1", "000027", "2024-02-29", "",
                                                           "示例单位（虚构）", "第一行\n第二行"])])

    def test_text_escaping_whitespace_line_breaks_and_long_versions(self):
        note = "第一行 <文字> & 符号\r\n_x000D_ 原样\r第三行"
        row = ("  S1-D2 ", 123456789012345678, "001", None, "", "  示例甲（虚构） ", note)
        raw = xlsx.write(HEADER, (r for r in [row, ROW]))
        self.assertEqual(xlsx.read(raw, HEADER)[0], (2, ["S1-D2", "123456789012345678", "001",
                                                         "", "", "示例甲（虚构）", note]))
        self.assertEqual(xlsx.read(raw, HEADER)[1][0], 3)

    def test_sparse_rows_and_shared_rich_strings_follow_actual_relationship(self):
        files = self.files
        xml = files.pop(SHEET)
        path = "xl/worksheets/sheet7.xml"
        files[path] = xml.replace("</sheetData>", """
            <row r="3"><c r="C3" s="1"/><c r="G3" t="inlineStr"><is><t>  </t></is></c></row>
            <row r="9"><c r="A9" t="s"><v>0</v></c><c r="B9" t="inlineStr"><is><t>2</t></is></c>
              <c r="F9" t="s"><v>1</v></c></row>
            <row r="158"><c r="C158" t="s"><v>2</v></c></row></sheetData>""")
        files["xl/sharedStrings.xml"] = f"""<sst xmlns="{MAIN}"><si><t> S1-D9 </t></si>
            <si><r><rPr><b/></rPr><t> 中文</t></r><r><t>&#10;虚构 </t></r><rPh><t>读音</t></rPh></si>
            <si><t>0003</t></si></sst>"""
        files[LINKS] = files[LINKS].replace("worksheets/sheet1.xml", "/" + path).replace(
            "</Relationships>", f'<Relationship Id="rId4" Type="{REL}/sharedStrings" '
                                'Target="sharedStrings.xml"/></Relationships>')
        files["[Content_Types].xml"] = files["[Content_Types].xml"].replace(SHEET, path).replace(
            "</Types>", '<Override PartName="/xl/sharedStrings.xml" '
                        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
        self.assertEqual(xlsx.read(pack(files), HEADER)[1:], [
            (9, ["S1-D9", "2", "", "", "", "中文\n虚构", ""]),
            (158, ["", "", "0003", "", "", "", ""]),
        ])

    def number(self, ref, value, code, custom=""):
        style = f'<numFmts count="1"><numFmt numFmtId="{code}" formatCode="{custom}"/></numFmts>' if custom else ""
        original = self.files[STYLES]
        self.files[STYLES] = original.replace("<fonts ", style + "<fonts ").replace(
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', f'<xf numFmtId="{code}"/>')
        raw = self.replace(ref, f'<c r="{ref}" s="0"><v>{value}</v></c>')
        self.files[STYLES] = original
        return raw

    def test_numeric_identifiers_need_an_explicit_padding_format(self):
        self.assertEqual(xlsx.read(self.number("C2", "27", 164, "000000"), HEADER)[0][1][2], "000027")
        for value, code, mask in (("27", 0, ""), ("27", 49, ""), ("27.8", 164, "0000"),
                                  ("1.2E8", 0, ""), ("1234567890123456", 164, "0"*18)):
            self.reject(self.number("C2", value, code, mask), "第 2 行 C 列.*前导零")
        self.reject(self.number("A2", "100", 0), "第 2 行 A 列.*文本")
        self.assertEqual(xlsx.read(self.number("B2", "7.0", 0), HEADER)[0][1][1], "7")
        for value in ("-1", "0", "1.3", "3e3", "1234567890123456"):
            self.reject(self.number("B2", value, 0), "第 2 行 B 列.*正整数")

    def test_dates_need_explicit_basis_and_whole_days(self):
        for serial, day in (("1", "1900-01-01"), ("59", "1900-02-28"), ("61.00", "1900-03-01"),
                            ("45351", "2024-02-29")):
            self.assertEqual(xlsx.read(self.number("D2", serial, 14), HEADER)[0][1][3], day)
        for serial in ("60", "0", "-1", "1.5", "2958466"):
            self.reject(self.number("D2", serial, 14), "第 2 行 D 列.*YYYY-MM-DD")
        self.reject(self.number("E2", "45351", 0), "第 2 行 E 列.*YYYY-MM-DD")
        self.reject(self.number("E2", "45351", 164, "&quot;yyyy-mm-dd&quot;"), "YYYY-MM-DD")
        self.files[BOOK] = self.files[BOOK].replace("<sheets>", '<workbookPr date1904="true"/><sheets>')
        for fmt in ("yyyy-mm-dd", r"yyyy\-mm\-dd", "yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"):
            self.assertEqual(xlsx.read(self.number("D2", "0", 164, fmt), HEADER)[0][1][3], "1904-01-01")
        self.assertEqual(xlsx.read(self.number("E2", "60", 14), HEADER)[0][1][4], "1904-03-01")
        self.files[BOOK] = self.files[BOOK].replace('date1904="true"', 'date1904="unknown"')
        self.reject(pack(self.files), "日期基准")

    def test_iso_dates_are_not_truncated_at_a_nonzero_time(self):
        for day in ("2025-03-04", "2025-03-04T00:00:00.000"):
            raw = self.replace("E2", f'<c r="E2" t="d"><v>{day}</v></c>')
            self.assertEqual(xlsx.read(raw, HEADER)[0][1][4], "2025-03-04")
        self.reject(self.replace("E2", '<c r="E2" t="d"><v>2025-03-04T11:11:11</v></c>'), "第 2 行 E 列")

    def test_never_uses_cached_formulas_or_guesses_unknown_cells(self):
        for data in ('<f>1+2</f><v>3</v>', '<f t="shared" si="0"/>', '<v>1</v><v>2</v>'):
            self.reject(self.replace("B2", f'<c r="B2">{data}</c>'), "第 2 行 B 列")
        for value in ('t="b"><v>1</v>', 't="e"><v>#N/A</v>', 't="s"><v>-1</v>', 't="s"><v>0</v>',
                      's="388"><v>1</v>', 't="inlineStr"><v>123</v>', 't="inlineStr"><is>缺少正文标记</is>'):
            self.reject(self.replace("G2", f'<c r="G2" {value}</c>'), "第 2 行 G 列")

    def test_only_one_visible_unmerged_plain_sheet(self):
        for path, old, new in (
            (BOOK, 'state="visible"', 'state="hidden"'),
            (BOOK, "</sheets>", '<sheet name="其他" state="veryHidden"/></sheets>'),
            (BOOK, "</workbook>", "<externalReferences/></workbook>"),
            (BOOK, "</workbook>", "<definedNames><definedName>1+2</definedName></definedNames></workbook>"),
            (SHEET, "</worksheet>", '<mergeCells><mergeCell ref="A2:C2"/></mergeCells></worksheet>'),
            (LINKS, 'Id="rId1"', 'Id="rId1" TargetMode="External"'),
            (LINKS, "worksheets/sheet1.xml", "worksheets/sheet2.xml"),
            (LINKS, "/styles\"", "/theme\""),
            (STYLES, "</styleSheet>", "<cellXfs/></styleSheet>"),
            ("[Content_Types].xml", "sheet.main+xml", "sheet.macroEnabled.main+xml"),
        ):
            with self.subTest(path=path, new=new):
                self.reject(pack({**self.files, path: self.files[path].replace(old, new)}))
        for name in ("xl/worksheets/sheet2.xml", "xl/vbaProject.bin", "xl/externalLinks/externalLink1.xml",
                     "xl/worksheets/_rels/sheet1.xml.rels", "xl/../other.xml"):
            self.reject(pack({**self.files, name: "<extra/>"}))

    def test_headers_extra_columns_bad_references_and_duplicate_rows(self):
        self.reject(self.replace("A1", ""), "第 1 行表头")
        for ref in ("A1", "C2", "H2", "A3", "AA2", ""):
            self.reject(self.replace("A2", f'<c r="{ref}"><v>1</v></c>'), "第 2 行")
        xml = self.files[SHEET]
        for ref in ("2", "0", "1048577", "3.0", "abc"):
            self.reject(pack({**self.files, SHEET: xml.replace("</sheetData>", f'<row r="{ref}"/></sheetData>')}))
        self.reject(pack({**self.files, SHEET: xml.replace("</sheetData>", "</sheetData><sheetData/>")}))
        self.reject(pack({**self.files, SHEET: re.sub(r'<row r="2".*?</row>', "", xml, flags=re.S)}), "没有设备资料")

    def test_maximum_nonempty_rows_and_export_validation(self):
        full = xlsx.write(HEADER, [ROW]*100)
        self.assertEqual(xlsx.read(full, HEADER)[-1][0], 101)
        files = unpack(full)
        files[SHEET] = files[SHEET].replace("</sheetData>",
            '<row r="102"/><row r="210"><c r="B210"><v>2</v></c></row></sheetData>')
        self.reject(pack(files), "第 210 行.*100")
        for rows in ([], [ROW]*101, [ROW[:-1]], [(*ROW[:-1], "\0")], [(*ROW[:-1], 42)],
                     [(ROW[0], False, *ROW[2:])], [(ROW[0], -1, *ROW[2:])]):
            with self.assertRaises(Problem) as caught:
                xlsx.write(HEADER, rows)
            self.assertEqual(caught.exception.status, 400)

    def test_archive_limits_malformed_xml_and_duplicate_entries(self):
        self.reject(self.raw + b" "*(256*1024), "256 KiB")
        self.reject(pack({**self.files, SHEET: " "*(2*1024*1024)}), "2 MiB")
        for raw in (None, b"", b"not a workbook", self.raw[:-100], pack({BOOK: "<workbook/>"})):
            self.reject(raw)
        for payload in ("<broken>", "<!DOCTYPE worksheet><worksheet/>", "<worksheet/>".encode("utf-16")):
            self.reject(pack({**self.files, SHEET: payload}))
        buf = io.BytesIO(self.raw)
        with warnings.catch_warnings(), ZipFile(buf, "a") as archive:
            warnings.simplefilter("ignore", UserWarning)
            archive.writestr(SHEET, self.files[SHEET])
        self.reject(buf.getvalue())


if __name__ == "__main__":
    unittest.main()
