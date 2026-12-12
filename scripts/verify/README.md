# 电力云平台 · 验证已提交版本

在仓库根目录执行一条命令，验证本机当前 `HEAD`。

```sh
python3 -B scripts/verify/verify.py
```

支持 macOS 和 Linux。需要 Git、Python 3.9 以上版本及其标准库 SQLite。前端验证还需要 Node.js 22.12 以上版本和 npm。无需先安装项目依赖或启动开发服务。

## 选择版本和范围

| 用途 | 命令 |
| --- | --- |
| 按指定版本完整验证 | `python3 -B scripts/verify/verify.py HEAD~1` |
| 仅服务端与启动器 | `python3 -B scripts/verify/verify.py --backend-only` |
| 仅前端检查、测试与构建 | `python3 -B scripts/verify/verify.py --frontend-only` |
| 仅使用已有 npm 缓存并显示完整输出 | `python3 -B scripts/verify/verify.py HEAD --offline --verbose` |

可将 `HEAD~1` 换成本机已有的提交号、分支名或标签。第一行显示本次使用的完整提交号。要复现一次结果，直接把该提交号传给命令。运行中即使分支继续前移，本次检查也使用同一提交。工作区与暂存区中尚未提交的变化不会进入验证。

## 检查内容

- **服务端**按顺序在 `services/api`、`modules`、`tests/api`、`scripts/dev` 执行 `unittest discover`，包含本机账号、业务模块、HTTP 联调和开发启动器测试。`--server-only` 是 `--backend-only` 的别名。
- **管理后台**执行 `biome check src tests`、`tsc --noEmit --incremental false`、`npm run test:api`、`npm test` 和 `npm run build`。提交中包含 `scripts/check-licenses.mjs` 时，加上 `--media` 只读核对依赖声明和构建字体。
- **PAD**执行 `npm test` 和 `npm run build`，包括临时 API 联调和类型检查。
- **大屏**执行 `npm test`、`scripts/check-api.mjs` 和 `npm run build`。`screen.py` 只在该检查的 Node 进程内将原本发往大屏开发代理的 API 请求送到独立的随机端口。它覆盖大屏客户端与实际 API 的数据核对，Vite 代理和浏览器渲染仍需另验。

前端联调也使用快照内的 Python 服务。测试只使用虚构数据和临时数据库，不需要真实账号。请只运行可信的本地提交，验证过程会执行该版本的代码和依赖安装脚本。

## 隔离与缓存

脚本用 `git archive` 提取所选范围的已提交源码，在仓库外的临时目录中执行。临时主目录、数据库、依赖和构建产物随副本清理。不会读取开发库、复用当前应用的 `node_modules`、启动固定端口的开发服务或操作现有进程。此命令不执行发布。

三个前端各按自己的锁文件执行 `npm ci --prefer-offline --no-audit --no-fund`。默认复用本机 npm 缓存，缺包时允许联网补齐。可通过 `npm_config_cache` 指向仓库外的其他缓存目录。使用 `--offline` 时，缺包会在对应应用的安装步骤报错。验证环境不继承个人 npm 配置、开发服务地址或登录模式变量。

## 返回结果

| 退出码 | 含义 |
| --- | --- |
| 0 | 所选步骤全部通过 |
| 1 | 提交不可用、环境错误、依赖安装失败、测试或构建失败 |
| 2 | 命令参数错误，例如同时选择两种单独验证范围 |
| 130 | 验证被中断 |

遇到首个失败步骤即退出，终端显示步骤、失败详情和子命令退出码。使用 `-v` 或 `--verbose` 查看完整输出。只需重新验证出现问题的一端时，可在同一提交号后加对应的范围选项。
