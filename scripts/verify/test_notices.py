"""用虚构的包信息和声明正文验证分发文件，无需 Node.js 或联网。"""
import json
import tempfile
import unittest
from pathlib import Path

import notices
import verify


class NoticesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def test_pad_requires_exact_copy(self):
        source = self.write("public/THIRD-PARTY-NOTICES.txt", b"sample\r\n")
        self.assertTrue(verify.declares_notices("pad", self.root))
        with self.assertRaisesRegex(RuntimeError, "dist/THIRD-PARTY"):
            notices.check_pad(self.root)
        target = self.write("dist/THIRD-PARTY-NOTICES.txt", source.read_bytes())
        notices.check_pad(self.root)
        target.write_bytes(b"sample\n")
        with self.assertRaisesRegex(RuntimeError, "字节不一致"):
            notices.check_pad(self.root)
        source.write_bytes(b"")
        target.write_bytes(b"")
        with self.assertRaisesRegex(RuntimeError, "文件为空"):
            notices.check_pad(self.root)

    def test_legacy_and_changed_layouts(self):
        self.write("vite.config.js", b"export default {base: './'}")
        for app in ("pad", "screen"):
            self.assertFalse(verify.declares_notices(app, self.root))
        self.write("README.md", b"assets/THIRD-PARTY-NOTICES.txt")
        self.write("vite.config.ts", b"export default {name: 'runtime-notices'}")
        self.write("output/licenses.txt", b"sample")
        self.assertTrue(verify.declares_notices("pad", self.root))
        self.assertTrue(verify.declares_notices("screen", self.root))
        with self.assertRaisesRegex(RuntimeError, "public/THIRD-PARTY"):
            notices.check_pad(self.root)
        with self.assertRaisesRegex(RuntimeError, "dist/licenses.txt"):
            notices.check_screen(self.root)

    def screen_fixture(self):
        packages = {}
        parts = []
        for source in ("three/LICENSE", "echarts/NOTICE", "echarts/LICENSE", "zrender/LICENSE",
                       "tslib/LICENSE.txt", "@fontsource/barlow-semi-condensed/LICENSE"):
            name = source.rsplit("/", 1)[0]
            key = f"node_modules/{name}"
            packages[key] = {"version": "1.0.0"}
            info = {"name": name, **packages[key]}
            self.write(f"{key}/package.json", json.dumps(info).encode())
            text = f"Sample {source}\r\n".encode()
            self.write(f"node_modules/{source}", text)
            parts.append(f"=== {source} ===\n\n".encode() + text + b"\n")
        self.write("package-lock.json", json.dumps({"packages": packages}).encode())
        return self.write("dist/licenses.txt", b"\n".join(parts))

    def test_screen_requires_complete_text_including_notice(self):
        target = self.screen_fixture()
        notices.check_screen(self.root)
        original = target.read_bytes()
        for changed in (original.replace(b"Sample echarts/NOTICE\r\n", b""),
                        original.replace(b"Sample three/LICENSE", b"Other"),
                        original.replace(b"\r\n", b"\n"), original + b"extra"):
            target.write_bytes(changed)
            with self.assertRaisesRegex(RuntimeError, "dist/licenses.txt"):
                notices.check_screen(self.root)
        target.unlink()
        with self.assertRaisesRegex(RuntimeError, "dist/licenses.txt"):
            notices.check_screen(self.root)

    def test_screen_checks_installed_sources_and_locked_versions(self):
        self.screen_fixture()
        (self.root / "node_modules/echarts/NOTICE").unlink()
        with self.assertRaisesRegex(RuntimeError, "echarts/NOTICE"):
            notices.check_screen(self.root)
        self.screen_fixture()
        self.write("node_modules/tslib/package.json", b'{"name":"tslib","version":"2.0.0"}')
        with self.assertRaisesRegex(RuntimeError, "tslib"):
            notices.check_screen(self.root)
        self.write("package-lock.json", b'{"packages":{}}')
        with self.assertRaisesRegex(RuntimeError, "three"):
            notices.check_screen(self.root)


if __name__ == "__main__":
    unittest.main()
