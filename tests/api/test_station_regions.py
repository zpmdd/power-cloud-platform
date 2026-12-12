"""虚构省市按可见站点返回，站内分区仍须逐站读取。"""
import unittest

if __package__:
    from . import test_activity_link
else:
    import test_activity_link


class StationDirectoryTest(unittest.TestCase):
    def test_regions_follow_the_visible_station_list_and_area_tree(self):
        api = test_activity_link.ActivityLinkTest()
        self.addCleanup(api.doCleanups)
        api.setUp()
        places = {
            "S1": dict(id="P1-C1", name="虚构一市"),
            "S2": dict(id="P1-C2", name="虚构二市"),
        }
        for demo in (True, False):
            with self.subTest(demo=demo), api.station(demo):
                scopes = {"operator": ["S1"], "reviewer": ["S1"], "manager": ["S1", "S2"]}
                if not demo:
                    scopes.update(manager=["S2"], reader=["S1"])
                for role, expected in scopes.items():
                    sites = api.request(role, "stations")
                    self.assertEqual([item["id"] for item in sites], expected)
                    for item in sites:
                        sid = item["id"]
                        self.assertEqual(item["region"], dict(
                            province=dict(id="P1", name="虚构甲省"), city=places[sid]))
                        route = "/stations/" + sid + "/assets"
                        tree = api.request(role, route + "/areas")
                        self.assertEqual((tree["id"], tree["name"]), (sid, item["name"]))
                        self.assertTrue(tree["children"])
                        area = tree["children"][0]
                        devices = api.request(role, route + "?areaId=" + area["id"])
                        self.assertEqual(len(devices), area["deviceCount"])
                        self.assertGreater(len(devices), 0)
                        for dev in devices:
                            self.assertEqual(dev["stationId"], sid)
                            self.assertEqual(dev["areaPath"][:2], [sid, area["id"]])
                        api.request(role, route + "?areaId=" + places[sid]["id"], status=404)
                    for sid in places.keys() - set(expected):
                        api.request(role, "/stations/" + sid + "/assets/areas", status=403)
                    api.unchanged()


if __name__ == "__main__":
    unittest.main()
