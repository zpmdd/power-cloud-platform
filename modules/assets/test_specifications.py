"""只用内存中的虚构设备、部件和样表。"""

import csv
import io
from unittest import TestCase

from modules.assets import specifications


class SpecificationTests(TestCase):
    device = dict(stationId="虚构站", id="虚构设备", components=[dict(id="虚构部件")])

    def test_blank_template_and_optional_readings(self):
        text = specifications.template(self.device, 0)
        rows = list(csv.reader(io.StringIO(text)))
        self.assertEqual(len(rows), 1 + 17 + 10)
        self.assertEqual([row[5] for row in rows[6:9]], ["额定峰值耐受电流", "隔离开关合母线转换电流", "机构功率"])
        self.assertEqual([row[5] for row in rows[11:15]],
                         ["断路器额定压力", "断路器最低功能压力", "母线隔室气体额定压力", "额定操作顺序"])
        self.assertTrue(all(row[-2:] == ["", ""] for row in rows[1:]))
        text = text.replace("额定电压,,", "额定电压,12.00,kV", 1)
        text = text.replace("隔离开关合母线转换电流,,", "隔离开关合母线转换电流,480,A")
        text = text.replace("母线隔室气体额定压力,,", "母线隔室气体额定压力,0.286,MPa")
        text = text.replace(",,,线路类型,,", ",,虚构支线,线路类型,虚构集电线路,")
        changes, saved = specifications.prepare(self.device, 0, [], text)
        self.assertEqual([(row["partId"], row["lineId"], row["value"], row["unit"]) for row in saved],
                         [("虚构部件", "", "12.00", "kV"), ("虚构部件", "", "480", "A"),
                          ("虚构部件", "", "0.286", "MPa"), ("", "虚构支线", "虚构集电线路", "")])
        self.assertEqual([(row["version"], row["sourceLine"]) for row in changes], [(1, 2), (1, 8), (1, 14), (1, 19)])

    def test_add_minimum_pressure_to_previous_nameplate(self):
        header = specifications.template(self.device, 0).splitlines()[0]
        text = "\n".join([header, "虚构站,虚构设备,0,虚构部件,,断路器额定压力,0.419,MPa",
                          "虚构站,虚构设备,0,虚构部件,,生产日期,2026-02,"])
        _, old = specifications.prepare(self.device, 0, [], text)
        new = specifications.template(self.device, 1).replace("断路器最低功能压力,,", "断路器最低功能压力,0.317,MPa")
        changes, saved = specifications.prepare(self.device, 1, old, new)
        self.assertEqual(len(changes), 1)
        parts, _ = specifications._group_parameters(saved)
        self.assertEqual(parts["虚构部件"], [
            old[0], dict(partId="虚构部件", lineId="", name="断路器最低功能压力", value="0.317",
                         unit="MPa", version=2, sourceLine=13), old[1],
        ])

    def test_update_one_line_preserves_another(self):
        header = specifications.template(self.device, 0).splitlines()[0]
        first = [f"虚构站,虚构设备,0,,虚构线路{ref},线路长度（公里）,{value},km" for ref, value in (("甲", 1), ("乙", 2))]
        _, old = specifications.prepare(self.device, 0, [], "\n".join([header, *first]))
        text = specifications.template(self.device, 1).replace(",,,线路长度（公里）,,", ",,虚构线路乙,线路长度（公里）,3,km")
        changes, saved = specifications.prepare(self.device, 1, old, text)
        self.assertEqual([row["previous"]["value"] for row in changes], ["2"])
        self.assertEqual([(row["value"], row["version"]) for row in saved], [("1", 1), ("3", 2)])
        self.assertEqual(old[1]["value"], "2")
