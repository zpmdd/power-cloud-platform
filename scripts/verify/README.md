# 电力云平台 · 验证已提交版本

如需先确认离线交付件能否启动，请先看[接收后在本机试启](../handover/README.md)。以下命令用于执行测试、构建和许可检查。

在仓库根目录执行一条命令，验证本机当前 `HEAD`。

```sh
python3 -B scripts/verify/verify.py
```

支持 macOS 和 Linux。请准备 Git、支持 SSL 的 Python 3.9 或更高版本，激活独立环境并运行 `python3 -m pip install -r services/api/requirements.txt`。Docker 必须连接本机，提前准备 `mysql:8.0.36` 镜像。各模式均会启动临时 MySQL，使用内存卷和随机回环端口，结束时删除容器。缺少镜像不会自动拉取。本机 HTTPS 联测用 `openssl` 生成一次性回环证书，缺少该命令时跳过此项。前端验证还需要 Node.js 22.13.0 以上版本和 npm。无需启动开发服务。

## 选择版本和范围

Docker 上下文须指向本机 Unix 套接字。预检和启动拒绝 TCP、SSH 等端点。启动后即使另一个终端切换了上下文，工具仍会在原端点回收容器。

| 用途 | 命令 |
| --- | --- |
| 按指定版本完整验证 | `python3 -B scripts/verify/verify.py HEAD~1` |
| 仅服务端、启动器与验证器自测 | `python3 -B scripts/verify/verify.py --backend-only` |
| 仅前端检查、测试与构建 | `python3 -B scripts/verify/verify.py --frontend-only` |
| 失败后继续其余独立步骤并汇总 | `python3 -B scripts/verify/verify.py HEAD --keep-going` |
| 仅使用已有 npm 缓存并显示完整输出 | `python3 -B scripts/verify/verify.py HEAD --offline --verbose` |

仅选用可信的原生双库提交。可将 `HEAD~1` 换成本机已有的提交号、分支名或标签。第一行显示实际使用的完整提交号，复现时使用该提交号。所有模式都会先核对原生服务和隔离测试入口，并拒绝仍导入旧驱动的历史版本，包括只完成部分测试切换的过渡提交。不会执行这些版本的代码。检查过程中分支移动、工作区或暂存区的未提交变化均不影响本次快照。

## 检查内容

- **服务端**按顺序在 `services/api`、`modules`、`tests/api`、`scripts/dev` 执行 `unittest discover`，包含本机账号、业务模块、HTTP 联调和开发启动器测试。`--server-only` 是 `--backend-only` 的别名。
- **验证器自测**在完整验证和 `--backend-only` 中运行。测试和被测脚本均来自指定提交的 `scripts/verify` 快照，不会递归启动验证。`--frontend-only` 不运行自测。
- **[离线恢复](../recovery/README.md)** 随含有恢复测试的提交执行，覆盖虚构业务库的清单核对、增量重建及回退。测试只使用临时副本。仅做前端验证时不运行这一组。
- **管理后台**执行 `biome check src tests`、`tsc --noEmit --incremental false`、`npm run test:api`、`npm test` 和 `npm run build`。提交中包含 `scripts/check-licenses.mjs` 时，加上 `--media` 只读核对依赖声明和构建字体。
- **PAD**执行 `npm test` 和 `npm run build`，包括临时 API 联调和类型检查。构建后逐字节比较 `dist/THIRD-PARTY-NOTICES.txt` 与 `public/THIRD-PARTY-NOTICES.txt`。
- **大屏**执行 `npm test`、`scripts/check-api.mjs` 和 `npm run build`。`screen.py` 只在该检查的 Node 进程内将原本发往大屏开发代理的 API 请求送到独立的随机端口。它覆盖大屏客户端与实际 API 的数据核对，Vite 代理和浏览器渲染仍需另验。
- 包含 `src/account.js` 的大屏版本另起独立的账号库和业务库，临时创建虚构身份。用该版本的实际大屏客户端按 3102 来源联调，验证岗位、单站与双站、不可见深链、设备、月报与运营数据、注销后停止请求。Node 请求显式带来源，浏览器预检、图形渲染和真实窗口另验。
- 包含 `scripts/check-imagery.mjs` 的版本额外验证航巡联动。临时库先写入两批虚构色块，复核建单并重放同一回执。大屏以管理者身份在报缺、归档后各读一次，按报缺月核对数量、设备明细、影像与任务关联和跨站隔离。该步骤不会写入在用的演示库。

大屏构建后，验证器按 `package-lock.json` 核对实装包名和版本，再按 Vite 插件的拼接顺序逐字节核对 `dist/licenses.txt`。六段原文依次为 Three.js 许可、Apache ECharts 的 NOTICE 和许可、ZRender 许可、tslib 许可及 Barlow Semi Condensed 字体许可。标题、分隔符和原文换行均参与比较。

旧提交未定义第三方声明时，不安排对应核对。验证器在安装依赖前检查 PAD 静态声明，以及各应用的说明、页面、包清单和 Vite 配置中的文件名或大屏插件名。已定义声明时，缺档、空文件或格式不符均会报错。分发目录或拼接规则改变时，请同步复核检查规则。

离线快照不传入外部数据库连接配置。验证器按实际执行数汇总 Python 测试，单列跳过数。需要独立空库的业务与边界测试请按[数据库说明](../database/README.md)另外运行。

前端联调也使用快照内的 Python 服务。测试只使用虚构数据和临时数据库，不需要真实账号。请只运行可信的本地提交，验证过程会执行该版本的代码和依赖安装脚本。

## 隔离与缓存

脚本用 `git archive` 提取所选范围的已提交源码，在仓库外的临时目录中执行。临时主目录、数据库、依赖和构建产物随副本清理。不会读取开发库、复用当前应用的 `node_modules`、启动固定端口的开发服务或操作现有进程。此命令不执行发布。

三个前端各按自己的锁文件执行 `npm ci --prefer-offline --no-audit --no-fund`。默认复用本机 npm 缓存，缺包时允许联网补齐。可通过 `npm_config_cache` 指向仓库外的其他缓存目录。使用 `--offline` 时，缺包会在对应应用的安装步骤报错。验证环境不继承个人 npm 配置、开发服务地址或登录模式变量。

## 返回结果

默认在首个失败步骤退出。加 `--keep-going` 后，脚本按原顺序继续执行独立步骤，最后按**步骤**列出通过、失败、跳过及跳过原因。汇总只包含所选范围，单个测试套件的用例数仍在对应步骤中显示。可与范围选项、`--offline` 和 `--verbose` 组合使用。

- 各个 Python 测试目录独立运行。某个目录失败后，其他目录及已选的前端验证继续执行。
- 前端运行环境检查包括 Node.js 版本和 npm 缓存位置。此项失败会跳过三端命令。单个应用安装依赖失败只跳过该应用后续检查、测试和构建。
- 安装成功后，静态检查、联调、自动化测试和构建分别执行。某个应用构建失败时，跳过该应用的声明或字体核对。
- 无法准备快照或收到中断信号时仍立即停止。任何步骤失败都不会返回成功。

| 退出码 | 含义 |
| --- | --- |
| 0 | 所选步骤全部通过 |
| 1 | 提交不可用、环境错误、依赖安装失败、测试或构建失败 |
| 2 | 命令参数错误，例如同时选择两种单独验证范围 |
| 130 | 验证被中断 |

终端会显示失败详情和失败子命令的退出码。使用 `-v` 或 `--verbose` 查看完整输出。复验时可在同一提交号后加对应的范围选项。

修改验证脚本后，可单独执行 `python3 -B -m unittest discover -s scripts/verify -v` 离线检查工作区中的流程和退出码。这组测试不安装依赖、不启动服务或构建。
