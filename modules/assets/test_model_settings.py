"""虚构站内型号的可登记状态、历史及七列样表兼容性。"""

import csv
import io
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

import testkit
from domain import Problem, STATIONS
from modules import assets


SETTINGS = "model-settings"
MODEL = "DEMO-03"
PATH = f"{SETTINGS}/{MODEL}"
HISTORY = PATH + "/history"
DEVICE = "S1-D3"
ROW = f"register/{DEVICE}"
CONFIRM = ROW + "/model"


class ManufacturerNameTest(unittest.TestCase):
    def test_name_revision_and_legacy_note(self):
        first = dict(stationId="虚构站", model="虚构型号", deviceIds=["虚构设备"], status="enabled",
                     version=1, type="虚构仪表", manufacturer="虚构目录厂家", note="")
        body = dict(version=1, type=first["type"], manufacturer=first["manufacturer"],
                    enabled=True, note="", reason="补充虚构全称")
        name = "虚构仪表制造有限公司"
        second = assets.model_settings._revision(first, dict(body, registeredManufacturerName=f" {name} "), "operator")
        third = assets.model_settings._revision(second, dict(body, version=2, note="虚构备注"), "operator")
        self.assertNotIn("registeredManufacturerName", first)
        self.assertEqual((second["version"], second["registeredManufacturerName"]), (2, name))
        self.assertEqual((third["version"], third["registeredManufacturerName"], third["manufacturer"]),
                         (3, name, first["manufacturer"]))


class ModelSettingsTest(unittest.TestCase):
    def setUp(self):
        self.db = testkit.module_db(self)
        with testkit.transaction(self.db):
            assets.initialize(self.db)
        device = self.request(DEVICE)
        self.enable = dict(version=0, type=device["type"], manufacturer=device["manufacturer"],
                           enabled=True, note="虚构备注", reason="虚构核对")
        self.confirm = dict(version=1, model=MODEL, settingVersion=1)

    def request(self, path, body=None, *, role="operator", sid="S1", query=None):
        method = "GET" if body is None else ("POST" if path == "register/import" else "PUT")
        return assets.handle(self.db, method, sid, path.split("/"), query or {}, role, body)

    def reject(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as error:
            self.request(*args, **kwargs)
        self.assertEqual(error.exception.status, status)
        self.assertTrue(str(error.exception).strip())

    def current(self):
        return next(r for r in self.request(SETTINGS) if r["model"] == MODEL)

    def test_pending_scope_and_no_seed_writes(self):
        pending = self.current()
        self.assertEqual(pending, dict(stationId="S1", model=MODEL, type="逆变器",
                                       manufacturer=self.enable["manufacturer"], deviceIds=[DEVICE],
                                       version=0, status="pending", note="", reason="", role=None, at=None))
        self.assertEqual(self.request(HISTORY), [])
        self.assertNotIn("modelConfirmation", self.request(ROW))
        self.reject(409, CONFIRM, dict(self.confirm, settingVersion=0))
        with patch.object(assets, "_station_assets", return_value=({}, {})):
            self.assertEqual(self.request(SETTINGS), [])
        for path, body in ((SETTINGS, None), (HISTORY, None), (PATH, self.enable), (CONFIRM, self.confirm)):
            self.reject(400, path, body, query={"q": ["DEMO"]})
        for role in ("manager", "reviewer"):
            self.assertEqual(len(self.request(SETTINGS, role=role)), 8)
            self.reject(403, PATH, self.enable, role=role)
            self.reject(403, CONFIRM, self.confirm, role=role)
        self.reject(403, SETTINGS, sid="S2")
        self.reject(403, PATH, self.enable, sid="S2")
        self.reject(404, "register/S2-D3/model", self.confirm)
        self.reject(404, "model-settings/DEMO-99/history")
        self.reject(404, "model-settings/DEMO-99", self.enable)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM assets_model_settings").fetchone()[0], 0)
        second = self.request(SETTINGS, sid="S2", role="manager")
        self.request(PATH, self.enable)
        self.assertEqual(self.request(SETTINGS, sid="S2", role="manager"), second)
        self.assertEqual(self.request(HISTORY, sid="S2", role="manager"), [])

    def test_explicit_disable_note_change_and_strict_versions(self):
        for patch_fields in (dict(version=True), dict(version=-1), dict(version=0.0), dict(enabled=1),
                             dict(enabled="true"), dict(note=None), dict(reason=1), dict(reason=" \t"),
                             dict(note="甲" * 301), dict(reason="乙" * 201), dict(type=None),
                             dict(manufacturer=[]), dict(role="operator"), dict(stationId="S1")):
            with self.subTest(patch_fields=patch_fields):
                self.reject(400, PATH, dict(self.enable, **patch_fields))
        self.reject(400, PATH, {})
        self.reject(409, PATH, dict(self.enable, type="箱变"))
        self.reject(409, PATH, dict(self.enable, manufacturer="另一虚构厂家"))
        disabled = self.request(PATH, dict(self.enable, enabled=False, note=" \ufeff ", reason="\u3000虚构停用  "))
        self.assertEqual((disabled["status"], disabled["version"], disabled["note"], disabled["reason"]),
                         ("disabled", 1, "", "虚构停用"))
        self.assertEqual(disabled["role"], "operator")
        self.assertEqual(datetime.fromisoformat(disabled["at"]).utcoffset(), timedelta(hours=8))
        self.reject(400, PATH, dict(self.enable, version=1, enabled=False, note=""))
        self.reject(409, PATH, self.enable)
        self.reject(409, CONFIRM, self.confirm)
        second = self.request(PATH, dict(self.enable, version=1, enabled=False,
                                         note="  " + "甲" * 300, reason="乙" * 200 + "  "))
        self.assertEqual((second["note"], second["reason"]), ("甲" * 300, "乙" * 200))
        self.assertEqual(self.request(HISTORY), [second, disabled])
        self.assertEqual(self.current(), second)
        other = self.request("model-settings/DEMO-04", self.enable)
        self.assertIn(other, self.request(SETTINGS))
        self.assertEqual(self.current(), second)

    def test_all_members_must_agree_and_history_freezes_membership(self):
        _, items = assets._station_assets(self.db, STATIONS[0])
        extra = dict(items["S1-D4"], model=MODEL)
        group = {**items, "S1-D4": extra}
        with patch.object(assets, "_station_assets", return_value=({}, group)):
            pending = self.current()
            for difference in (dict(type="箱变"), dict(manufacturer="另一虚构厂家"),
                               dict(type=""), dict(manufacturer=None)):
                group["S1-D4"] = dict(extra, **difference)
                self.assertEqual(self.current(), dict(pending, status="conflict", type="", manufacturer=""))
                self.reject(409, PATH, self.enable)
                self.reject(409, CONFIRM, self.confirm)
            group["S1-D4"] = extra
            first = self.request(PATH, self.enable)
            self.assertEqual(first["deviceIds"], [DEVICE, "S1-D4"])
            group["S1-D4"] = dict(extra, manufacturer="另一虚构厂家")
            self.assertEqual(self.current(), dict(first, status="conflict", type="", manufacturer=""))
            self.reject(409, CONFIRM, self.confirm)
        self.assertEqual(self.current(), dict(first, deviceIds=[DEVICE]))
        for change in (dict(type="箱变"), dict(manufacturer="另一虚构厂家")):
            changed = {**items, DEVICE: dict(items[DEVICE], **change)}
            with patch.object(assets, "_station_assets", return_value=({}, changed)):
                self.assertEqual(self.current(), dict(first, deviceIds=[DEVICE], status="conflict",
                                                      type="", manufacturer=""))
                self.reject(409, PATH, dict(self.enable, version=1, enabled=False, **change))
                self.reject(409, CONFIRM, self.confirm)
                self.assertEqual(self.request(HISTORY), [first])
        self.assertEqual(self.request(ROW + "/history"), [])

    def test_confirmation_checks_two_versions_and_preserves_current_device(self):
        before = {path: self.request(path) for path in (DEVICE, "models", "types", "stats", "models/" + MODEL)}
        original = self.request(ROW)
        self.request(PATH, self.enable)
        for change in (dict(version=True), dict(settingVersion=True), dict(settingVersion="1"),
                       dict(model=1), dict(model="  "), dict(version=1.0), dict(modelConfirmation={})):
            self.reject(400, CONFIRM, dict(self.confirm, **change))
        self.reject(400, CONFIRM, {})
        self.reject(409, CONFIRM, dict(self.confirm, model="DEMO-04"))
        self.reject(409, CONFIRM, dict(self.confirm, version=2))
        self.reject(409, CONFIRM, dict(self.confirm, settingVersion=2))
        saved = self.request(CONFIRM, self.confirm)
        stamp = saved["modelConfirmation"]
        self.assertEqual(stamp, dict(model=MODEL, type=self.enable["type"], manufacturer=self.enable["manufacturer"],
                                     settingVersion=1, registerVersion=2, role="operator", at=stamp["at"]))
        self.assertEqual(datetime.fromisoformat(stamp["at"]).utcoffset(), timedelta(hours=8))
        self.assertEqual(saved, dict(original, version=2, modelConfirmation=stamp))
        self.assertEqual(self.request(ROW + "/history")[0]["at"], stamp["at"])
        self.reject(409, CONFIRM, self.confirm)
        self.reject(409, CONFIRM, dict(self.confirm, version=2))
        self.request(PATH, dict(self.enable, version=1, enabled=False))
        self.reject(409, CONFIRM, dict(self.confirm, version=2, settingVersion=2))
        self.request(PATH, dict(self.enable, version=2))
        self.reject(409, CONFIRM, dict(self.confirm, version=2))
        updated = self.request(CONFIRM, dict(self.confirm, version=2, settingVersion=3))
        self.assertEqual(updated["modelConfirmation"]["registerVersion"], 3)
        self.assertEqual(updated["modelConfirmation"]["settingVersion"], 3)
        assets.initialize(self.db)
        self.assertEqual(self.request(ROW), updated)
        self.assertEqual(self.request(ROW + "/history")[1]["modelConfirmation"], stamp)
        self.assertEqual([row["version"] for row in self.request(HISTORY)], [3, 2, 1])
        self.assertEqual({path: self.request(path) for path in before}, before)

    def preview(self, note, other=False):
        text = self.request("register/export")[2].removeprefix("\ufeff")
        rows = list(csv.reader(io.StringIO(text)))
        self.assertEqual(rows[0], "设备编号,版本,资产编号,投运日期,登记日期,运维单位,备注".split(","))
        self.assertEqual(len(rows), 9)
        for row in rows[1:]:
            self.assertEqual(len(row), 7)
            if row[0] == DEVICE or (other and row[0] == "S1-D1"):
                row[-1] = note
        output = io.StringIO(newline="")
        csv.writer(output).writerows(rows)
        report = self.request("register/import", dict(preview=True, csv=output.getvalue()))
        self.assertEqual(report["changed"], 2 if other else 1)
        self.assertTrue(report["previewId"])
        return dict(preview=False, csv=output.getvalue(), previewId=report["previewId"])

    def test_old_preview_and_import_history_keep_their_own_confirmation(self):
        first = self.preview("虚构初次导入")
        self.request(PATH, self.enable)
        batch = self.request("register/import", first)
        self.assertNotIn("modelConfirmation", batch["rows"][0])
        other = self.request("register/S1-D1")
        stale = self.preview("虚构旧批次", other=True)
        confirmed = self.request(CONFIRM, dict(self.confirm, version=2))
        stamp = confirmed["modelConfirmation"]
        self.reject(409, "register/import", stale)
        self.assertEqual(self.request("register/S1-D1"), other)
        self.assertEqual(self.request(ROW), confirmed)
        self.assertEqual(len(self.request("register/imports")), 1)
        self.request(PATH, dict(self.enable, version=1, enabled=False))
        edit = {k: confirmed[k] for k in ("version", "assetCode", "commissionedAt",
                                         "registeredAt", "organization", "note")}
        edit["note"] = "虚构单次修订"
        self.reject(400, ROW, dict(edit, modelConfirmation=stamp))
        self.assertEqual(self.request(ROW, edit), dict(confirmed, version=4, note=edit["note"]))
        current = self.preview("虚构停用后导入")
        for preview in (True, False):
            body = dict(csv=current["csv"], preview=True) if preview else current
            self.reject(400, "register/import", dict(body, modelConfirmation=stamp))
        later = self.request("register/import", current)
        self.assertEqual(later["rows"][0]["modelConfirmation"], stamp)
        self.assertEqual(self.request(ROW)["version"], 5)
        self.request(PATH, dict(self.enable, version=2))
        final = self.request(CONFIRM, dict(self.confirm, version=5, settingVersion=3))
        self.assertEqual(final["modelConfirmation"]["registerVersion"], 6)
        for saved in (batch, later):
            self.assertEqual(self.request("register/imports/" + saved["id"]), saved)
        history = self.request(ROW + "/history")
        self.assertNotIn("modelConfirmation", history[-1])
        self.assertEqual([r["modelConfirmation"] for r in history[1:-1]], [stamp] * 3)

    def test_outer_rollback_restores_both_versions(self):
        original = self.request(ROW)
        self.db.begin_write()
        self.request(PATH, self.enable)
        self.request(CONFIRM, self.confirm)
        self.db.rollback()
        self.assertEqual(self.current()["status"], "pending")
        self.assertEqual(self.request(HISTORY), [])
        self.assertEqual(self.request(ROW), original)
        self.assertEqual(self.request(ROW + "/history"), [])


if __name__ == "__main__":
    unittest.main()
