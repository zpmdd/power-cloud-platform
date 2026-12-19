"""在大屏快照目录运行接口检查，临时 API 只绑定回环地址随机端口。"""
import json
import secrets
import subprocess
import sys
import tempfile
import threading
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path

# 原脚本固定请求开发代理。仅在这个 Node 进程里把该地址的 API 请求送到临时服务。
CHECK = """
const send = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input);
  if (url.origin !== 'http://127.0.0.1:5173' || !url.pathname.startsWith('/api/')) {
    throw new Error('大屏接口检查只能访问测试 API');
  }
  url.port = process.argv[1];
  return send(url, { ...init, redirect: 'error' });
};
await import('./scripts/check-api.mjs');
"""


def check_imagery(port):
    """仅给本进程新建的临时库写入虚构任务。大屏在建单、归档后分别只读核对。"""
    from modules.imagery.test_imagery import step, submit

    def send(path, body=None, role="operator"):
        data = json.dumps(body).encode() if body is not None else None
        with closing(HTTPConnection("127.0.0.1", port, timeout=10)) as client:
            client.request("POST" if data else "GET", "/api/stations/S1/" + path, data,
                           {"X-Demo-Role": role, "Content-Type": "application/json"})
            response = client.getresponse()
            if response.status != 200:
                raise RuntimeError(f"航巡演练接口返回 {response.status}")
            return json.load(response)

    before = send("defects")
    path = submit(send)
    row = send(path + "/actions", step(4, "approve"), "reviewer")
    if send(path + "/actions", step(4, "approve"), "reviewer") != row:
        raise RuntimeError("复核重放回执不一致")
    month = row["history"][-1]["at"][:7]
    selected = [item for item in before if item["reportedAt"][:7] == month]
    archived = sum(item["status"] == "archived" for item in selected)
    prior = dict(total=len(selected), open=len(selected) - archived, archived=archived)
    for status in ("reported", "archived"):
        if status == "archived":
            action = "defects/" + row["defectId"] + "/actions"
            send(action, dict(action="submit", version=1, note="虚构处理"))
            send(action, dict(action="archive", version=2, note="虚构归档"), "reviewer")
        fixture = dict(month=month, order=row["defectId"], task=row["taskId"], device=row["deviceId"],
                       caseId=row["id"], status=status, prior=prior)
        subprocess.run(["node", "scripts/check-imagery.mjs", str(port), json.dumps(fixture)], check=True)


@contextmanager
def api(path, **options):
    from server import create_server

    with create_server(path, **options) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


def check_accounts(root):
    from identity import create_account

    accounts = root / "accounts.sqlite"
    users = []
    for role, sites in (("operator", ["S1"]), ("manager", ["S2"]), ("manager", ["S1", "S2"])):
        pair = [secrets.token_hex(12), secrets.token_urlsafe(32)]
        create_account(accounts, *pair, role, sites)
        users.append(pair)
    with api(root / "business.sqlite", accounts_path=accounts) as port:
        # 临时登录信息仅通过标准输入传入。校验完成标记，空脚本、未执行或异常均失败。
        result = subprocess.run(["node", str(Path(__file__).with_name("account-screen.mjs")), str(port)],
                                input=json.dumps(users).encode(), capture_output=True, timeout=60)
    if result.returncode or result.stdout.strip() != b"screen-account:ok":
        raise RuntimeError("账号大屏联调未通过，请核对独立登录、授权站点、站月及运营数据")
    print("账号大屏 · 岗位、单站与双站、深链、月报、运营及注销核对通过")


def main():
    sys.path.insert(0, str(Path.cwd().parents[1] / "services/api"))
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        with api(root / "demo.sqlite") as port:
            result = subprocess.run(["node", "--input-type=module", "--eval", CHECK, str(port)])
            if result.returncode:
                return result.returncode
            if Path("scripts/check-imagery.mjs").is_file():
                check_imagery(port)
        if Path("src/account.js").is_file():
            check_accounts(root)
    return 0


if __name__ == "__main__":
    sys.exit(main())
