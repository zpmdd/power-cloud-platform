"""仅用内存中的虚构卷内资料核对登记、修订与回执。"""
import json
import unittest

from . import registrations as local


class RegistrationTests(unittest.TestCase):
    def test_revision_keeps_first_entry_and_saved_version(self):
        key = "R-" + "a" * 32
        start, changed = "2026-11-30T16:20:00+08:00", "2026-12-01T09:10:00+08:00"
        create = dict(requestId="1" * 32, type="work", project=None, sourceTicketId=None,
                      title=" 虚构工作票资料甲 ", fileRef="虚构乙卷·第 03 件", note="")
        first = local._fields(create, creating=True)
        original = local._entry("S1", key, start, 1, start, "operator", first)
        self.assertEqual(original["title"], "虚构工作票资料甲")
        self.assertIsNone(original["reason"])
        edit = dict(requestId="2" * 32, version=1, title="虚构工作票资料甲修订",
                    fileRef="虚构乙卷·第 04 件", note="虚构目录", reason=" 虚构编目更正 ")
        second = local._revision(original, edit["version"], local._fields(edit, creating=False))
        detail = local._history("S1", key, [(2, changed, "operator", json.dumps(second)),
                                           (1, start, "operator", json.dumps(first))])
        current = detail["current"]
        self.assertEqual(detail["versions"], [current, original])
        self.assertEqual((current["registrationId"], current["registeredAt"], current["at"]), (key, start, changed))
        self.assertEqual((current["title"], current["fileRef"], current["note"], current["reason"]),
                         (edit["title"], edit["fileRef"], edit["note"], "虚构编目更正"))
        receipt = local._receipt(detail, create["requestId"], original)
        self.assertEqual((receipt["requestId"], receipt["savedVersion"], receipt["current"]["version"]),
                         (create["requestId"], 1, 2))

    def test_source_project_stays_with_local_revision(self):
        source = dict(id="虚构原票甲", type="operation", project="虚构项目部", status="voided")
        body = dict(requestId="3" * 32, type="operation", sourceTicketId=source["id"], project=None,
                    title="虚构操作票资料", fileRef="虚构甲卷·第 01 件", note=None)
        first = local._fields(body, creating=True)
        first["project"] = local._source_project(first, source)
        edit = dict(requestId="4" * 32, version=1, title=first["title"], fileRef=first["fileRef"],
                    note="虚构目录补注", reason="补充虚构说明")
        second = local._revision(dict(first, version=1), 1, local._fields(edit, creating=False))
        self.assertEqual((second["type"], second["sourceTicketId"], second["project"]),
                         ("operation", source["id"], "虚构项目部"))
        self.assertEqual(first["note"], "")
        self.assertNotIn("status", second)
