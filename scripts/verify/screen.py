"""在大屏快照目录运行接口检查，临时 API 只绑定回环地址随机端口。"""
import json
import subprocess
import sys
import tempfile
import threading
from contextlib import closing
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


def main():
    sys.path.insert(0, str(Path.cwd().parents[1] / "services/api"))
    from server import create_server

    with tempfile.TemporaryDirectory() as tmp, create_server(Path(tmp) / "demo.sqlite") as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            result = subprocess.run(["node", "--input-type=module", "--eval", CHECK, str(server.server_port)])
            if result.returncode == 0 and Path("scripts/check-imagery.mjs").is_file():
                check_imagery(server.server_port)
            return result.returncode
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    sys.exit(main())
