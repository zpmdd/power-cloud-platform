"""只在临时目录签发本次测试的回环证书。客户端信任范围限于独立的 SSLContext。"""
import json
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from http.client import HTTPSConnection
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "services" / "api"))
import testkit
import database
import server


class LocalHttpsTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        self.db = testkit.fresh(self)
        self.cert = root / "cert.pem"
        self.key = root / "key.pem"

    def test_config_rejected_before_opening_database(self):
        self.cert.write_text("invalid")
        self.key.write_text("invalid")
        for args in (["--tls-cert", self.cert], ["--tls-key", self.key],
                     ["--tls-cert", self.cert, "--tls-key", self.key]):
            with self.subTest(flag=args[0], count=len(args)):
                result = subprocess.run([sys.executable, "-B", server.__file__, "--port", "0", *args],
                                        env=testkit.environment(self.db), capture_output=True, timeout=10)
                self.assertEqual(result.returncode, 2)
                self.assertIn(b"HTTPS", result.stderr)
                self.assertNotIn(str(self.key).encode(), result.stderr)
                with closing(database.connect(self.db)) as raw:
                    self.assertFalse(database.Connection(raw, self.db).tables())

    @unittest.skipUnless(shutil.which("openssl"), "生成一次性本机测试证书需要 openssl")
    def test_local_https(self):
        config = self.cert.parent / "local.cnf"
        config.write_text("[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=alt\n"
                          "[dn]\nCN=localhost\n[alt]\nsubjectAltName=IP:127.0.0.1\n"
                          "basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\n")
        subprocess.run(["openssl", "req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes",
                        "-sha256", "-days", "1", "-config", config, "-keyout", self.key,
                        "-out", self.cert], check=True, capture_output=True, timeout=20)
        trusted = ssl.create_default_context(cafile=str(self.cert))
        context = server.local_tls(self.cert, self.key)
        self.assertGreaterEqual(context.minimum_version, ssl.TLSVersion.TLSv1_2)
        with server.create_server(self.db, tls_context=context) as api:
            thread = Thread(target=api.serve_forever, args=(0.05,), daemon=True)
            thread.start()
            try:
                def get(ctx, station):
                    with closing(HTTPSConnection(*api.server_address, context=ctx, timeout=3)) as client:
                        client.request("GET", f"/api/stations/{station}/energy?month=2026-11",
                                       headers={"X-Demo-Role": "operator"})
                        response = client.getresponse()
                        return response.status, json.load(response)

                # 一个尚未开始握手的连接不能阻止其他工作台建立连接。
                with socket.create_connection(api.server_address, timeout=3):
                    status, body = get(trusted, "S1")
                    self.assertEqual(status, 200)
                    self.assertEqual(len(body["days"]), 30)
                with self.assertRaises(ssl.SSLCertVerificationError):
                    get(ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT), "S1")
                self.assertEqual(get(trusted, "S2")[0], 403)
                first = body["days"][0]
                payload = json.dumps(dict(version=first["version"], kwh=first["kwh"] + 1,
                                          reason="虚构来源核对")).encode()
                for method, data in (("PUT", payload), ("POST", b"invalid")):
                    with closing(HTTPSConnection(*api.server_address, context=trusted, timeout=3)) as client:
                        client.request(method, "/api/stations/S1/energy/" + first["date"], data,
                                       {"Origin": "https://example.invalid", "Content-Type": "application/json"})
                        response = client.getresponse()
                        self.assertEqual(response.status, 403)
                        self.assertIsNone(response.getheader("Access-Control-Allow-Origin"))
                        self.assertEqual(json.loads(response.read()), {"error": "仅允许本机页面"})
                oversized = b"x" * (2 * 1024 * 1024 + 1)
                for headers, status in (({}, 400), ({"Origin": "https://example.invalid"}, 403)):
                    with closing(HTTPSConnection(*api.server_address, context=trusted, timeout=3)) as client:
                        client.request("POST", "/api/stations/S1/imagery", oversized, headers)
                        response = client.getresponse()
                        self.assertEqual(response.status, status)
                        self.assertIn("error", json.loads(response.read()))
                self.assertEqual(get(trusted, "S1"), (200, body))
            finally:
                api.shutdown()
                thread.join()
