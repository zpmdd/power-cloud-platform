# 电力云平台 · 接收后在本机试启

交付时可在浏览器打开同目录的[部署与恢复记录单](record.html)。它可以直接离线填写，按实际情况记录目标版本、现场结果和证据编号，打印或另存 PDF 后交接。关闭页面前请保存，网页没有自动存档。下文的本机演练与现场记录分开留存。

拿到可信的本地 Git 仓库和交付提交号后，在仓库根目录运行。仅用于本机虚构演练，无需配置业务库、账号库或停止在用服务。

请使用已完成 MySQL 和达梦切换的交付版本。试启与验证工具共用取版检查。缺失原生入口或仍导入旧驱动的提交会在依赖检查和启动之前被拒绝，包括只试 API 和仅预检。

1. 准备 macOS 或 Linux、Git、支持 SSL 的 Python 3.9 或更高版本。激活独立 Python 环境，按 `services/api/requirements.txt` 安装 `PyMySQL[rsa]` 及依赖。
2. 确认 Docker 指向本机、引擎已启动、缓存中有 `mysql:8.0.36`，且允许使用临时内存卷和随机回环端口。仅试 API 也需要此镜像。不要使用远端 Docker 上下文。
3. 试启三端还需要 Node.js 22.13.0 或更高版本、配套 npm 和同平台同锁文件的 npm 缓存。试启不会自动拉取镜像或在线补包。

```sh
python3 -B scripts/handover/handover.py HEAD
```

示例用本机 `HEAD`。核对交付件时，把 `HEAD` 换成独立取得的**完整提交号**，核对开头显示的完整号。也接受本地唯一的小写十六进制短号（至少七位）。工具只解析一次提交，用 `git archive` 取出源码和锁文件。业务和前端取自该提交，编排工具取自运行命令的仓库。请使用配套工具，仅运行可信代码。

| 接收时的情况 | 在仓库根目录执行 |
| --- | --- |
| 先检查环境和全部离线依赖，不启动服务 | `python3 -B scripts/handover/handover.py HEAD --check-only` |
| 还没有 Node.js 或前端缓存，先试服务端 | `python3 -B scripts/handover/handover.py HEAD --api-only` |
| 只检查服务端依赖，不监听端口 | `python3 -B scripts/handover/handover.py HEAD --api-only --check-only` |
| 试启 API 和三端并保留本地摘要 | `python3 -B scripts/handover/handover.py HEAD --json ../handover.json` |

## 核对结果

预检与试启都要求本机 Docker 的 Unix 套接字。若上下文指向 TCP 或 SSH 端点，请先选用本机引擎。

- **预检**在仓库外创建临时主目录和源码副本，检查原生数据库接口、Python 驱动、API 导入和本机镜像。仅预检不创建容器、不建库、不监听端口。三端预检还检查 Node.js 版本、npm 和缓存位置。逐端用锁文件执行 `npm ci --offline --no-audit --no-fund --ignore-scripts`，复用开发启动器检查直接依赖及命令入口，再导入 Next.js 或 Vite。跳过安装脚本，不联网补包，不复用工作区的 `node_modules`。仅预检时也需要安装到临时目录的空间。
- **试启**由系统为每个服务在 `127.0.0.1` 分配临时端口。用 `scripts/database/isolated.py` 创建一次性 MySQL 容器，API 用配套版本的 `testkit.fresh()` 新建随机虚构演示库。只有 API 子进程接收临时连接配置，前端、npm 和摘要不接收。核对一站范围、2026 年 11 月 30 条日报合计 5,459,280 kWh，以及越站请求返回 403。后台核对首页跳转和月度对账 HTML。PAD 和大屏核对首页及 JavaScript 入口。大屏的运行时代理仅指向本次 API，再以管理者读取两个虚构站点。
- **退出**在成功、步骤失败、超时、Ctrl+C 或收到终止信号时先停止本次进程组，再移除临时 MySQL 容器和工作副本。容器创建期间的中断延后到可安全清理时处理。不会按端口查杀进程。单端离线安装限时 240 秒，容器就绪等待另计，单个应用启动和 HTTP 请求各限时 60 秒。断电或强制杀死主进程时无法保证清理。
- **摘要**包含完整提交号、范围、模式、已检测的工具版本、步骤状态和耗时（毫秒）。失败时按步骤提示，未执行的步骤不计入分母。按需指定一次 `--json`，只在仓库外已有目录写一个新文件，需要支持硬链接。不会覆盖已有文件或软链接。摘要不保存路径、账号、凭据、端口、响应内容或原始日志。提交解析失败时提交号为空。
- 通过管道只取部分进度时，下游提前关闭读取端不会停止试启。工具继续检查和回收临时服务，仍可用 `--json` 核对最终结果。即使管道已关闭，查询帮助也会返回 `0`，无效参数或重复指定摘要路径返回 `2`，参数错误提示不会回显传入值。如需中断，请向试启进程发送中断信号。
- 退出码为 `0` 表示所选范围通过，`1` 表示检查、清理或写结果失败，`2` 表示命令参数格式错误，`130` 表示中断。仅 API 或仅预检的通过结果不能用来确认三端已启动。

## 缺依赖时

先在仓外新建专用虚拟环境。下面的离线示例要求 `VENV` 指向仓外新目录、`WHEELS` 指向已备好的同平台 Python 依赖目录。镜像可在获准的准备机拉取并用 `docker image save` 导出，在接收机用 `docker image load` 导入后核对标签。缺少驱动、Docker 或镜像时预检失败。

```sh
python3 -m venv "${VENV:?}"
. "$VENV/bin/activate"
python3 -m pip install --no-index --find-links "${WHEELS:?}" -r services/api/requirements.txt
docker image inspect mysql:8.0.36 --format '{{.Os}} {{.Architecture}}'
python3 -B scripts/handover/handover.py HEAD --api-only --check-only
```

前端先用 `node --version` 和 `npm --version` 核实当前终端。工具默认读取本机 npm 默认缓存，也可把 `npm_config_cache` 指向仓库外已有的缓存目录。不继承个人 npm 配置文件。若缓存缺包，试启前会停止并指出失败的应用。

若需准备新缓存，请在**允许联网的准备机**使用相同系统、处理器架构、Node.js、npm 和目标提交的干净副本。将 `CACHE` 指向仓库外新建的专用空目录，以下准备步骤会重新安装该副本的依赖。接收机的试启命令不会执行这些联网准备步骤。

```sh
(
  set -eu
  export npm_config_cache="${CACHE:?}"
  for app in admin pad screen; do
    npm --prefix "apps/$app" ci --ignore-scripts --no-audit --no-fund
  done
)
```

按允许的方式提供该专用缓存中的 `_cacache` 目录，保留目录名，避免携带个人配置和日志。在接收机将 `CACHE` 设为 `_cacache` 的上一级目录，再对指定提交重试。

```sh
npm_config_cache="${CACHE:?}" python3 -B scripts/handover/handover.py HEAD
```

## 验证边界与复跑

完成试启后，可对相同完整提交号执行[测试和构建验证](../verify/README.md)。两条命令都从含该提交的 Git 仓库运行。

这里验证的是一次性 MySQL 下本机开发服务的 HTTP 响应。显式达梦环境需另行验证。不会打开浏览器、执行页面交互、做生产构建、恢复既有数据库或切换服务。浏览器跨域、WebGL、真实设备、账号授权、部署环境、回退及现场签收需另行验证。离线参数约束依赖安装，不提供不可信代码的网络沙箱。

- 用 `python3 -B scripts/database/isolated.py python3 -B -m unittest discover -s scripts/handover -v` 单独运行工具自测。试启子进程会自行创建和清理专属容器，不复用外层测试库。使用当前本地提交的真实临时 API，模拟前端依赖命令，覆盖失败清理、版本、摘要和防覆盖。三端实际试启按页首命令复跑。
- [全量验证](../verify/README.md)负责自动化、静态检查、生产构建及许可核对。需要时另跑 `python3 -B scripts/verify/verify.py HEAD --offline`。
- [本机开发](../dev/README.md)负责保留服务供交互使用。
