"""用正常登录的临时虚构身份，核对巡检图片与任务、历史和站点的对应关系。"""
import base64
import struct
import unittest
import zlib
from contextlib import closing
from http.client import HTTPConnection

from identity import test_business


def pixel(gray):
    """运行时生成单像素灰度图，不读取外部图片。"""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", 1, 1, 8, 0, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(bytes([0, gray]))) + chunk(b"IEND", b""))


def photo(content):
    # 各批同名、内容不同，核对时以实际返回字节为准。
    return dict(name="虚构样图.png", dataUrl="data:image/png;base64," + base64.b64encode(content).decode())


def photo_path(task, ref):
    return f"/stations/{task['stationId']}/evidence/{task['id']}/{ref['id']}"


class PhotoAccessTest(unittest.TestCase):
    # 复用独立业务库、随机身份、回环服务、正常登录和清理逻辑，避免继承并重复执行其他用例。
    setUp = test_business.BusinessTest.setUp
    service = test_business.BusinessTest.service
    request = test_business.BusinessTest.request

    def assert_image_bytes(self, path, content):
        for role in ("operator", "reviewer"):
            with closing(HTTPConnection("127.0.0.1", self.port, timeout=5)) as client:
                client.request("GET", "/api" + path, headers=self.headers[role])
                response = client.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers.get_content_type(), "image/png")
                self.assertEqual(response.read(), content)

    def assert_photo(self, task, ref, content):
        path = photo_path(task, ref)
        self.assert_image_bytes(path, content)
        # 管理者的登录范围只有二站。未登录时不提供任何身份信息。
        for role, expected in (("manager", 403), (None, 401)):
            error = self.request(role, path, status=expected)
            self.assertEqual(set(error), {"error"})
        # 另一站自己的业务范围中没有这份任务和图片。
        self.request("manager", photo_path(dict(task, stationId="S2"), ref), status=404)

    def assert_history(self, task, rounds):
        path = f"/stations/S1/inspections/{task['id']}/history"
        for role in ("operator", "reviewer"):
            detail = self.request(role, path)
            self.assertEqual((detail["version"], detail["status"]), (task["version"], task["status"]))
            submissions = [row["photos"] for row in detail["history"] if row["action"] == "submit"]
            self.assertEqual(submissions, rounds)
            self.assertEqual(detail["photos"], rounds[-1])
        self.request("manager", path, status=403)
        self.request(None, path, status=401)

    def test_return_and_resubmit_with_historical_photos(self):
        first, kept, replacement = pixel(40), pixel(120), pixel(220)
        with self.service():
            plan = self.request("operator", "/stations/S1/standards/plans?enabled=true")["items"][0]
            task = self.request("operator", test_business.TASKS, dict(planId=plan["id"], planVersion=plan["version"]))
            items = task["inspectionItems"]
            self.assertTrue(items)
            path = f"{test_business.TASKS}/{task['id']}/actions"
            submitted = self.request("operator", path, dict(
                action="submit", version=task["version"], note="虚构初次填报",
                answers=test_business.answers(items, False), photos=[photo(first), photo(kept)]))
            original = submitted["photos"]
            self.assertEqual(len(original), 2)
            self.request(None, test_business.TASKS, status=401)
            self.request("manager", test_business.TASKS, status=403)
            self.assertEqual(self.request("manager", "/stations/S2/tasks"), [])
            self.assert_history(submitted, [original])
            self.assert_photo(submitted, original[0], first)

            returned = self.request("reviewer", path, dict(
                action="return", version=submitted["version"], note="虚构补充要求"))
            self.assertEqual(returned["status"], "returned")
            self.assert_history(returned, [original])
            self.assert_photo(returned, original[1], kept)

            body = dict(action="submit", version=returned["version"], note="虚构补交",
                        answers=test_business.answers(items, True),
                        photos=[{"id": original[1]["id"]}, photo(replacement)])
            self.request("operator", path, dict(body, version=submitted["version"]), status=409)
            self.assert_history(returned, [original])
            revised = self.request("operator", path, body)
            current = revised["photos"]
            self.assertEqual(len(current), 2)
            self.assertEqual(current[0], original[1])
            self.assertNotIn(original[0], current)
            self.assert_history(revised, [original, current])
            self.assert_photo(revised, original[0], first)
            self.assert_photo(revised, current[0], kept)
            self.assert_photo(revised, current[1], replacement)

            archived = self.request("reviewer", path, dict(
                action="archive", version=revised["version"], note="虚构归档"))
            self.assertEqual(archived["status"], "archived")

        # 业务数据持久化后由三个临时身份重新登录，分别打开首轮独有、保留和新增的图片。
        with self.service():
            self.assert_history(archived, [original, current])
            self.assert_photo(archived, original[0], first)
            self.assert_photo(archived, current[0], kept)
            self.assert_photo(archived, current[1], replacement)

    def test_same_station_tasks_and_independent_demo(self):
        with self.service():
            plan = self.request("operator", "/stations/S1/plans")[0]
            pairs = []
            for content in (pixel(10), pixel(200)):
                task = self.request("operator", test_business.TASKS, {"planId": plan["id"]})
                path = f"{test_business.TASKS}/{task['id']}/actions"
                result = self.request("operator", path, dict(
                    action="submit", version=task["version"], note="虚构文字填报", photos=[photo(content)]))
                ref = result["photos"][0]
                self.assert_photo(result, ref, content)
                pairs.append((result, ref))
            (left, left_photo), (right, right_photo) = pairs
            self.assertNotEqual(left["id"], right["id"])
            for role in ("operator", "reviewer"):
                self.request(role, photo_path(left, right_photo), status=404)
                self.request(role, photo_path(right, left_photo), status=404)

        with self.service(demo=True):
            self.assertEqual(self.request("operator", test_business.TASKS), [])
            for task, ref in pairs:
                self.request("reviewer", photo_path(task, ref), status=404)
            # 演示库能独立完成同一业务，前述空结果仅由数据隔离产生。
            demo = self.request("operator", test_business.TASKS, {"planId": plan["id"]})
            sample = pixel(70)
            result = self.request("operator", f"{test_business.TASKS}/{demo['id']}/actions", dict(
                action="submit", version=demo["version"], note="虚构演示填报", photos=[photo(sample)]))
            self.assert_image_bytes(photo_path(demo, result["photos"][0]), sample)


if __name__ == "__main__":
    unittest.main()
