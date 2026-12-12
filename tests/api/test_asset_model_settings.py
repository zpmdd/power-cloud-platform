"""用真实站点接口核对虚构型号启停、台账版本、导入回执和操作记录。"""
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Barrier
from urllib.parse import quote

if __package__:
    from . import test_activity_link, test_asset_register
else:
    import test_activity_link, test_asset_register


SETTINGS = "assets/model-settings"
REGISTER = "assets/register"
DEVICE = "S1-D3"
ROW = REGISTER + "/" + DEVICE


class AssetModelSettingsTest(unittest.TestCase):
    def setUp(self):
        self.api = test_activity_link.ActivityLinkTest()
        self.addCleanup(self.api.doCleanups)
        self.api.setUp()

    def preview(self, row):
        text = test_activity_link.worksheet(dict(row, note="虚构导入资料"))
        report = self.api.send(REGISTER + "/import", dict(preview=True, csv=text))
        self.assertEqual((report["changed"], report["invalid"]), (1, 0))
        self.assertTrue(report["previewId"])
        self.api.unchanged()
        return dict(preview=False, csv=text, previewId=report["previewId"])

    def permissions(self, path, body):
        api = self.api
        for role in ("reviewer", api.reader):
            api.send(path, body, 403, role=role, method="PUT")
        api.request("operator", "/stations/S2/" + path.replace("S1-", "S2-"), body, 403, method="PUT")
        api.unchanged()

    def test_model_settings_register_and_activity(self):
        api = self.api
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                self.check_flow()

    def test_simultaneous_settings_and_register_changes(self):
        api = self.api

        def race(left, right):
            start = Barrier(2, timeout=5)

            def put(request):
                path, body = request
                start.wait()
                return test_asset_register.AssetRegisterTest.request(
                    api, "operator", "/stations/S1/" + path, body, (200, 409), method="PUT")

            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(put, [left, right]))
            self.assertEqual(sum("error" in item for item in responses), 1)
            return next(item for item in responses if "error" not in item)

        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                device = api.send("assets/" + DEVICE)
                model = device["model"]
                path = SETTINGS + "/" + quote(model, safe="")
                body = dict(version=0, type=device["type"], manufacturer=device["manufacturer"],
                            enabled=True, note="虚构甲组", reason="虚构核对")
                enabled = race((path, body), (path, dict(body, note="虚构乙组")))
                api.changed("asset", ("设置设备型号登记状态", model, 1, "operator"))
                self.assertEqual(api.send(path + "/history"), [enabled])
                row = api.send(ROW)
                confirm = dict(version=row["version"], model=model, settingVersion=enabled["version"])
                edit = test_asset_register.edit(row, note="虚构单笔修订")
                result = race((ROW + "/model", confirm), (ROW, edit))
                if "modelConfirmation" in result:
                    action = "确认台账登记型号"
                    self.assertEqual(result["note"], row["note"])
                    self.assertEqual(result["modelConfirmation"]["settingVersion"], 1)
                else:
                    action = "修订设备台账资料"
                    self.assertEqual(result["note"], edit["note"])
                api.changed("asset", (action, DEVICE, 2, "operator"))
                self.assertEqual(api.send(ROW), result)
                self.assertEqual(len(api.send(ROW + "/history")), 1)

    def check_flow(self):
        api = self.api
        before = {path: api.send(path) for path in (
            "assets/models", "assets/types", "assets/stats", "assets/" + DEVICE, "devices/" + DEVICE)}
        device = before["assets/" + DEVICE]
        model = device["model"]
        path = SETTINGS + "/" + quote(model, safe="")
        initial = next(s for s in api.send(SETTINGS, role="reviewer") if s["model"] == model)
        same_code = api.request("manager", "/stations/S2/" + SETTINGS)
        self.assertIn(model, {s["model"] for s in same_code})
        self.assertIn(DEVICE, initial["deviceIds"])
        self.assertEqual(initial, dict(stationId="S1", model=model, type=device["type"],
                                      manufacturer=device["manufacturer"], status="pending",
                                      version=0, deviceIds=initial["deviceIds"], role=None,
                                      at=None, note="", reason=""))
        self.assertEqual(api.send(path + "/history"), [])
        api.request("operator", "/stations/S2/" + SETTINGS, status=403)
        original = api.send(ROW)
        self.assertNotIn("modelConfirmation", original)
        pending = self.preview(original)
        enable = dict(version=0, type=device["type"], manufacturer=device["manufacturer"],
                      enabled=True, note="虚构甲批", reason="虚构现场核对")
        confirm = dict(version=original["version"], model=model, settingVersion=1)
        self.permissions(path, enable)
        api.send(path + "?unused=1", enable, 400, method="PUT")
        api.send(ROW + "/model", confirm, 409, method="PUT")
        api.unchanged()

        def change(body):
            result = api.send(path, body, method="PUT")
            version = body["version"] + 1
            self.assertEqual(result, dict(initial, version=version, at=result["at"], role="operator",
                                          status="enabled" if body["enabled"] else "disabled",
                                          note=body["note"], reason=body["reason"]))
            self.assertEqual(datetime.fromisoformat(result["at"]).utcoffset(), timedelta(hours=8))
            api.changed("asset", ("设置设备型号登记状态", model, version, "operator"))
            api.send(path, body, 409, method="PUT")
            api.unchanged()
            return result

        first = change(enable)
        self.permissions(ROW + "/model", confirm)
        api.send(ROW + "/model", dict(confirm, role="operator"), 400, method="PUT")
        saved = api.send(ROW + "/model", confirm, method="PUT")
        snapshot = saved["modelConfirmation"]
        self.assertEqual(snapshot, dict(model=model, type=device["type"], manufacturer=device["manufacturer"],
                                        registerVersion=2, settingVersion=1, role="operator", at=snapshot["at"]))
        self.assertEqual(datetime.fromisoformat(snapshot["at"]).utcoffset(), timedelta(hours=8))
        self.assertEqual(saved, dict(original, version=2, modelConfirmation=snapshot))
        api.changed("asset", ("确认台账登记型号", DEVICE, 2, "operator"))
        api.send(REGISTER + "/import", pending, 409)
        api.send(ROW + "/model", confirm, 409, method="PUT")
        api.send(ROW + "/model", dict(confirm, version=2), 409, method="PUT")
        self.assertEqual(api.send(ROW), saved)
        self.assertEqual(api.send(REGISTER + "/imports"), [])
        api.unchanged()

        second = change(dict(enable, version=1, enabled=False, reason="虚构停用"))
        api.send(ROW + "/model", dict(confirm, version=2, settingVersion=2), 409, method="PUT")
        update = test_activity_link.edit(saved, note="虚构单笔修订")
        api.send(ROW, dict(update, modelConfirmation=snapshot), 400, method="PUT")
        api.unchanged()
        edited = api.send(ROW, update, method="PUT")
        self.assertEqual(edited, dict(saved, version=3, note=update["note"]))
        api.changed("asset", ("修订设备台账资料", DEVICE, 3, "operator"))
        batch = api.send(REGISTER + "/import", self.preview(edited))
        self.assertEqual(batch["rows"], [dict(edited, line=2, version=4, note="虚构导入资料")])
        api.changed("asset", ("导入设备台账资料", DEVICE, 4, "operator"))

        third = change(dict(enable, version=2, note="", reason="虚构复核"))
        api.send(ROW + "/model", dict(confirm, version=4), 409, method="PUT")
        api.unchanged()
        final = api.send(ROW + "/model", dict(confirm, version=4, settingVersion=3), method="PUT")
        api.changed("asset", ("确认台账登记型号", DEVICE, 5, "operator"))
        latest = final["modelConfirmation"]
        self.assertEqual(latest, dict(snapshot, registerVersion=5, settingVersion=3, at=latest["at"]))
        self.assertEqual(api.send(ROW, role=api.reader), final)
        self.assertEqual(api.send(path + "/history", role=api.reader), [third, second, first])
        history = api.send(ROW + "/history", role="reviewer")
        self.assertEqual([(r["version"], r["modelConfirmation"]) for r in history],
                         [(5, latest), (4, snapshot), (3, snapshot), (2, snapshot)])
        self.assertEqual(api.send(REGISTER + "/imports/" + batch["id"]), batch)
        self.assertEqual(api.request("manager", "/stations/S2/" + SETTINGS), same_code)
        self.assertEqual(api.request("manager", "/stations/S2/" + path + "/history"), [])
        self.assertEqual({key: api.send(key) for key in before}, before)
        api.check_pages(2, resource="asset")


if __name__ == "__main__":
    unittest.main()
