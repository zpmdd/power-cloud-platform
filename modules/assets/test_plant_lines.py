"""仅在内存中核对虚构线路本体档案。"""

import json
from unittest import TestCase

from modules.assets import plant_lines, specifications


class PlantLineTests(TestCase):
    fields = dict(bayCode="", name="虚构线路本体", type="线路", model="", manufacturer="", runState="在运")

    def test_six_fields_without_parameters(self):
        saved = plant_lines._profile(self.fields)
        self.assertEqual(saved, self.fields)
        revised = dict(self.fields, model="虚构型号")
        self.assertEqual(plant_lines._profile(revised, saved), revised)

    def test_order_and_six_field_revision(self):
        rows = [dict(name=name, value=f"虚构值 {i:02d}") for i, name in enumerate(specifications._LINE)]
        self.assertEqual(len(rows), 10)
        profile = plant_lines._profile(dict(self.fields, lineParameters=rows[::-1]))
        saved = json.loads(json.dumps(profile, ensure_ascii=False))
        self.assertEqual(saved, dict(self.fields, lineParameters=rows))
        revised = plant_lines._profile(dict(self.fields, runState="检修"), saved)
        self.assertEqual(revised, dict(saved, runState="检修"))
        self.assertEqual(saved["runState"], "在运")

    def test_partial_parameters_keep_supplied_text(self):
        length = dict(name="线路长度（公里）", value="003.2000")
        wiring = dict(name="接线方式", value="虚构  方式")
        saved = plant_lines._profile(dict(self.fields, lineParameters=[length]))
        revised = plant_lines._profile(dict(self.fields, model="虚构型号", lineParameters=[wiring]), saved)
        self.assertEqual(revised["lineParameters"], [wiring, length])
        self.assertEqual(saved["lineParameters"], [length])

    def test_line_size_keeps_recorded_name_and_value(self):
        rows = [dict(name=name, value=f"虚构值 {i:02d}") for i, name in enumerate(specifications._LINE)]
        rows[3] = dict(name="线径大小", value="虚构径级 07")
        old = plant_lines._profile(dict(self.fields, lineParameters=rows))
        size = dict(name="线径大小（mm²）", value="007.5000")
        expected = rows[:3] + [size] + rows[4:]
        profile = plant_lines._profile(dict(self.fields, lineParameters=expected[::-1]))
        saved = json.loads(json.dumps(profile, ensure_ascii=False))
        self.assertEqual(saved["lineParameters"][3], dict(name="线径大小（mm²）", value="007.5000"))
        self.assertEqual(saved["lineParameters"], expected)

        revised = dict(self.fields, model="虚构型号")
        updated = plant_lines._profile(dict(revised, lineParameters=[size]), old)
        self.assertEqual(updated["lineParameters"], expected)
        self.assertEqual(old["lineParameters"][3], dict(name="线径大小", value="虚构径级 07"))
        self.assertEqual(plant_lines._profile(revised, saved)["lineParameters"], expected)
        partial = plant_lines._profile(dict(revised, lineParameters=[rows[0]]), saved)
        self.assertEqual(partial["lineParameters"], expected)
