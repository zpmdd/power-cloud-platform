// 由 handover.py 在归档内各应用目录运行。只向父进程报告本次实际监听的端口。
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const [app, api, ready] = process.argv.slice(1);
const host = "127.0.0.1";
let server;
if (app === "admin") {
  const { default: next } = await import("next");
  server = createServer().listen(0, host);
  await once(server, "listening");
  const admin = next({ dev: true, hostname: host, port: server.address().port });
  await admin.prepare();
  server.on("request", admin.getRequestHandler());
} else {
  const { createServer: vite } = await import("vite");
  const proxy = app === "screen" ? { "/api": api } : {};
  const dev = await vite({ server: { host, proxy, hmr: false, open: false } });
  if (app === "screen" && dev.config.server.proxy["/api"] !== api) {
    throw new Error("大屏代理未隔离");
  }
  // 部分 Vite 版本的 dev.listen(0) 会退回默认端口。直接交给 Node 分配。
  server = dev.httpServer;
  server.listen(0, host);
  await once(server, "listening");
}
writeFileSync(ready, String(server.address().port), { flag: "wx" });
