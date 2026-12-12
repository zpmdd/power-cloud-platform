"""在大屏快照目录运行接口检查，临时 API 只绑定回环地址随机端口。"""
import subprocess
import sys
import tempfile
import threading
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


def main():
    sys.path.insert(0, str(Path.cwd().parents[1] / "services/api"))
    from server import create_server

    with tempfile.TemporaryDirectory() as tmp, create_server(Path(tmp) / "demo.sqlite") as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            return subprocess.run(["node", "--input-type=module", "--eval", CHECK,
                                   str(server.server_port)]).returncode
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    sys.exit(main())
