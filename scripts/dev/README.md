# 电力云平台本机开发

脚本仅监听 `127.0.0.1`。以下命令在仓库根目录执行。仅使用虚构账号和虚构业务数据。默认使用演示角色。管理后台、大屏和 PAD 也可以使用本机账号。

## 首次准备

macOS 或 Linux 需要 Python 3.9 及以上，含标准库 `sqlite3`。单独运行 API 无需 Node.js。API 默认使用 MySQL，达梦通过 `POWER_DB_DRIVER=dm` 选择。请先按[数据库配置](../database/README.md)准备独立库和驱动。使用服务端账号模式时传 `--account-mode`。仅文件模式使用 `--accounts` 及路径。后台和大屏需要 Node.js 22 或更高版本，PAD 需要 22.12 或更高版本。

首次使用时只安装需要的前端依赖。已有对应依赖可跳过，`npm ci` 会重新安装该目录下的依赖。

```sh
npm --prefix apps/admin ci
npm --prefix apps/screen ci
npm --prefix apps/pad ci
```

## 启动和停止

```sh
python3 scripts/dev/dev.py
```

默认在前台启动 API、后台和大屏。终端逐项显示就绪地址和服务日志。按 **Ctrl+C** 停止本次启动的所有模块。也可在同一仓库的另一个终端执行 `python3 scripts/dev/dev.py stop`，停止本仓库由脚本管理的全部模块，包括单独启动的 PAD。

| 模块 | 本机地址 | 启动方式 |
| --- | --- | --- |
| `api` | [站点列表](http://127.0.0.1:8100/api/stations) | Python 和当前业务库 |
| `admin` | [管理后台](http://127.0.0.1:3100/) | Next.js 开发服务器 |
| `screen` | [演示大屏](http://127.0.0.1:5173/) 或 [账号大屏](http://127.0.0.1:3102/) | Vite 开发服务器，账号模式需显式选择 |
| `pad` | [演示 PAD](http://127.0.0.1:5180/) 或 [账号 PAD](http://127.0.0.1:3101/) | Vite 开发服务器，按需选择 |

`start`、`check`、`stop` 后可以列出一个或多个模块名。选择前端时不会自动补启 API。

| 场景 | 命令 |
| --- | --- |
| 仅检查默认三项 | `python3 scripts/dev/dev.py check` |
| 启动全部四项并使用临时库 | `python3 scripts/dev/dev.py start --with-pad --temp-db` |
| 已有本机 API，只启后台与大屏 | `python3 scripts/dev/dev.py start admin screen` |
| 只启 PAD | `python3 scripts/dev/dev.py start pad` |
| 仅启 API，使用独立端口和临时库 | `python3 scripts/dev/dev.py start api --api-port 18100 --temp-db` |
| 在另一个终端启动后台和演示 PAD 连接上述 API | `python3 scripts/dev/dev.py start admin pad --api-port 18100` |
| 只停止大屏和 PAD | `python3 scripts/dev/dev.py stop screen pad` |

演示大屏通过 Vite 把同源 `/api` 代理到本机 8100，选择它时不能改用其他 API 端口。账号大屏、后台和 PAD 支持 `--api-port`，该端口不能与所选前端冲突。前端端口见 [API 允许的本机来源](../../services/api/README.md)。

## 本机账号与演示角色分开使用

先按 [本机账号交互建号说明](../../services/api/identity/README.md) 创建虚构账号。下面的命令在终端提示后才输入虚构用户名和口令。请勿把口令写在命令、文件或日志中。没有默认账号。

```sh
PYTHONPATH=services/api python3 -B -m identity --db local/accounts.sqlite --role operator --stations S1
python3 scripts/dev/dev.py check --accounts local/accounts.sqlite --api-port 8101
python3 scripts/dev/dev.py start --accounts local/accounts.sqlite --api-port 8101
```

指定 `--accounts` 后默认只启动 API 和 [管理后台](http://127.0.0.1:3100/)。示例使用 API 端口 8101，省略 `--api-port` 时仍为 8100。

如需查看[账号大屏](http://127.0.0.1:3102/)，先停止上一次启动。大屏单独登录，只供有站点权限的 `manager` 只读查看。若尚无虚构管理者，可用第一行命令交互创建。显式列出 `api admin screen` 即可同批启动，命令末尾再加 `--with-pad` 可同时启动账号 PAD。

```sh
PYTHONPATH=services/api python3 -B -m identity --db local/accounts.sqlite --role manager --stations S1
python3 scripts/dev/dev.py check api admin screen --accounts local/accounts.sqlite --api-port 8101
python3 scripts/dev/dev.py start api admin screen --accounts local/accounts.sqlite --api-port 8101
```

如需现场巡检，先按 Ctrl+C 停止上一次启动，再用 `--with-pad` 或显式选择 `api admin pad` 一起启动。后台和 [账号 PAD](http://127.0.0.1:3101/) 需要分别登录。PAD 仅支持有 S1 权限的 `operator`。

```sh
python3 scripts/dev/dev.py check --accounts local/accounts.sqlite --api-port 8101 --with-pad
python3 scripts/dev/dev.py start --accounts local/accounts.sqlite --api-port 8101 --with-pad
```

| 显式 SQLite 模式 | 账号库 | 文件业务库 | 示例 API 端口 |
| --- | --- | --- | --- |
| 演示角色 `--sqlite` | 不使用 | `local/demo.sqlite` | 8100 |
| 本机账号 | `local/accounts.sqlite` | `local/identity-business.sqlite` | 8101 |

三个文件必须相互独立。账号库相对路径按仓库根目录解析，可放在 `local/`、`private/`、`.secrets/` 或仓库外。切换模式前，先停止上一次启动的服务。切回文件演示时运行 `python3 scripts/dev/dev.py start api admin screen pad --sqlite`。

也可在不同终端分别启动账号 API 和所需前端，保持 API 端口一致。此例使用临时业务库，停止 API 后保留已创建的虚构账号。

```sh
python3 scripts/dev/dev.py start api --accounts local/accounts.sqlite --api-port 8101 --temp-db
python3 scripts/dev/dev.py start admin --accounts local/accounts.sqlite --api-port 8101
python3 scripts/dev/dev.py start screen --accounts local/accounts.sqlite --api-port 8101
python3 scripts/dev/dev.py start pad --accounts local/accounts.sqlite --api-port 8101
```

单独启动前端时，`--accounts` 仅选择登录模式，前端不会读取账号库。另开终端执行 `python3 scripts/dev/dev.py stop screen` 可单独停止大屏，`python3 scripts/dev/dev.py stop api admin pad` 停止其余三项。停止时不加 `--accounts`。

- 启动器显式设置后台的 `NEXT_PUBLIC_IDENTITY_MODE` 和大屏、PAD 的 `VITE_IDENTITY_MODE`。本机账号用 `local`，演示用 `demo`。后台的 `NEXT_PUBLIC_API_BASE`、账号大屏和 PAD 的 `VITE_API_BASE` 为 `http://127.0.0.1:<API 端口>/api`。演示大屏显式将 `VITE_API_BASE` 置空，保留同源代理。这些值覆盖终端和前端 `.env` 文件中的旧值。
- 账号后台与大屏同批启动时，后台收到 `NEXT_PUBLIC_ACCOUNT_SCREEN=1`。与 PAD 同批启动时收到 `NEXT_PUBLIC_ACCOUNT_PAD=1`。两个开关独立，未选择的模块以及演示模式对应的开关显式设为 `0`。单独启停大屏或 PAD 不会更新正在运行的后台入口，分开启动时可直接打开对应地址。

## 数据与退出

- 默认业务库重启后保留。只改端口不会更换业务库。需要隔离本次数据时可用 `--temp-db` 显式选择临时 SQLite，不能与 `--account-mode` 合用。每次会在 `local/dev/` 下新建独立目录，停止 API 后清理本次业务库，原库保持不变。
- `check` 和 `start` 会按选择检查 API 导入、Node.js 版本、前端直接依赖、运行目录与监听端口。`check` 不连接数据库，驱动和数据库可用性由 API 启动时实际验证。有冲突时整批退出，保留原服务。脚本不自动安装依赖或执行生产构建。开发框架仍可能生成缓存或辅助文件。
- 每个模块在同一仓库内只由一个启动器管理。`check` 和 `start` 会检查所选模块的锁。两种模式的大屏共用 `screen.lock`，切换模式前需停止原大屏，即使另一端口空闲。`stop` 通过 `local/dev/` 中的文件锁请求停止，等待启动器释放锁。未持锁的旧文件可保留。手动启动的服务由原终端管理。
- API 就绪检查会匿名请求站点列表。演示模式应返回 200 和 JSON 数组，账号模式应返回 401 和登录提示。前端检查首页响应或重定向。若 60 秒内未就绪或某个子进程意外退出，启动器返回非零退出码并回收同批服务。收到 Ctrl+C、SIGTERM 或 SIGHUP 也会清理。进程组收到终止信号后若超过 5 秒仍未退出，启动器会强制结束该组。
- 强制杀死启动器本身（SIGKILL）或断电时无法保证清理。重新启动前请确认原服务是否仍在运行。脚本不会按端口查杀进程。

## 启动器回归

```sh
python3 -B -m unittest discover -s scripts/dev -v
```

测试使用回环地址上的临时端口、独立 SQLite 库、真实 API 和模拟前端命令，无需安装前端依赖。覆盖依赖预检、端口和模块锁冲突、两种模式的大屏与 PAD 选择及后台入口、环境变量和模拟 `.env.local` 覆盖、就绪判断、库文件隔离、分模块停止、信号退出、超时以及工作进程回收。页面功能与生产构建需在对应应用中另行验证。
