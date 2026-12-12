"""带图动作与普通表单沿用不同的请求体上限。"""
import unittest

from server import request_limit


class RequestLimitTest(unittest.TestCase):
    def test_photo_actions(self):
        for resource in ("tasks", "defects"):
            parts = f"/api/stations/S1/{resource}/example/actions".split("/")
            with self.subTest(resource=resource):
                self.assertEqual(request_limit("POST", parts), 4 * 1024 * 1024)
                self.assertEqual(request_limit("PUT", parts), 64 * 1024)

    def test_regular_forms(self):
        for path in ("/api/login", "/api/stations/S1/defects", "/api/stations/S1/defects/example",
                     "/api/stations/S1/defects//actions", "/api/stations//tasks/example/actions",
                     "/api/stations/S1/production/tasks/example/actions", "/api/stations/S1/tasks/import",
                     "/api/stations/S1/defects/example/photos/image", "/api/stations/S1/events/example/actions"):
            with self.subTest(path=path):
                self.assertEqual(request_limit("POST", path.split("/")), 64 * 1024)

    def test_production_submission_with_photos_has_a_dedicated_route(self):
        path = "/api/stations/S1/production/tasks/example/submissions"
        self.assertEqual(request_limit("POST", path.split("/")), 4 * 1024 * 1024)
        for method in ("GET", "PUT"):
            self.assertEqual(request_limit(method, path.split("/")), 64 * 1024)
        for other in (path.replace("/S1/", "//"), path.replace("/example/", "//"), path + "/extra",
                      path.replace("tasks", "requests"), path.replace("submissions", "actions"),
                      path.replace("/production/", "/"), path.replace("/api/", "/")):
            self.assertEqual(request_limit("POST", other.split("/")), 64 * 1024)

    def test_training_photos_only_for_an_existing_record_path(self):
        path = "/api/stations/S1/training/records/example/photos"
        self.assertEqual(request_limit("POST", path.split("/")), 4 * 1024 * 1024)
        self.assertEqual(request_limit("PUT", path.split("/")), 64 * 1024)
        for other in (path.replace("/S1/", "//"), path.replace("/example/", "//"),
                      path.replace("records", "certificates"), path + "/example",
                      path.removesuffix("/photos"), path.removesuffix("/example/photos"),
                      path.replace("/api/", "/"), path.replace("/training/", "/tasks/")):
            with self.subTest(other=other):
                self.assertEqual(request_limit("POST", other.split("/")), 64 * 1024)

    def test_only_the_append_path_accepts_a_larger_register_body(self):
        path = "/api/stations/S1/assets/register/S1-D1/attachments"
        self.assertEqual(request_limit("POST", path.split("/")), 1024 * 1024)
        for method in ("GET", "PUT"):
            self.assertEqual(request_limit(method, path.split("/")), 64 * 1024)
        for other in (path.replace("/S1/", "//"), path.replace("/S1-D1/", "//"), path + "/file",
                      path.replace("register", "models"), path.replace("assets", "defects"),
                      path.removesuffix("/attachments"), "/api/stations/S1/assets/register/import"):
            with self.subTest(path=other):
                self.assertEqual(request_limit("POST", other.split("/")), 64 * 1024)

    def test_workbook_limit_does_not_change_csv_or_other_paths(self):
        path = "/api/stations/S1/assets/register/import.xlsx"
        self.assertEqual(request_limit("POST", path.split("/")), 384 * 1024)
        self.assertEqual(request_limit("PUT", path.split("/")), 64 * 1024)
        for other in (path[:-5], path.replace("S1", ""), path.replace("register", "models"),
                      path.replace("import", "export"), path + "/extra"):
            self.assertEqual(request_limit("POST", other.split("/")), 64 * 1024)
