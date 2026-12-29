"""内存中的虚构型号参数表，不连接数据库。"""
from base64 import b64decode
from unittest import TestCase

from modules.assets import catalog, model_reference


class ReferenceTest(TestCase):
    def test_sample_sheet(self):
        model = dict(model="DEMO-01", **model_reference.model_info("DEMO-01", "逆变器"))
        parameters = catalog.details(model["model"], [])["parameters"]
        sheet = model_reference.data_sheet("虚构站", model, parameters)
        self.assertEqual(sheet["model"], model["model"])
        attachment = model["attachments"][0]
        self.assertEqual(sheet["id"], attachment["id"])
        self.assertIn("目录基础参数节选", attachment["name"])
        self.assertIn(model["model"], attachment["name"])
        self.assertIsNone(attachment["uploadedAt"])
        self.assertEqual(sheet["fields"], [("额定功率", "100 kW"), ("交流电压", "400 V")])
        self.assertTrue(b64decode(sheet["pdfBase64"]).startswith(b"%PDF-"))
        sample = model["sampleParameters"]
        self.assertEqual(sample[0], dict(name="最大输入电压", value=967, unit="V"))
        self.assertEqual([row["name"] for row in sample + parameters].count("最大输入电压"), 1)
        self.assertIn("MPPT 电压范围", [row["name"] for row in sample])
