# 电力云平台

面向电站运维团队的本机应用。后台、大屏和 PAD 共用一套站点、设备、日报和任务数据。系统提供两个**虚构光伏电站**，可以从修改一条日报开始，核对月报和大屏，也可以从巡检方案发出一张工单，跟踪到退回、补交和归档。

## 开始体验

macOS 或 Linux 需要 Python 3.9 及以上版本（含 SQLite）、Node.js 22.12 及以上版本和 npm。大屏需要浏览器支持 WebGL 2。在仓库根目录执行以下命令。

```sh
npm --prefix apps/admin ci
npm --prefix apps/screen ci
npm --prefix apps/pad ci
python3 scripts/dev/dev.py start --with-pad --temp-db
```

三端联演需要后台 3100、大屏 5173、PAD 5180 和 API 8100 四个本机端口。大屏和 PAD 默认连接 8100。等启动器逐项报告就绪后再打开下方页面。直接打开站点列表时，服务默认按运行员显示一站。

按 Ctrl+C 停止本次服务并清理临时业务库。想保留虚构数据时，启动命令去掉 `--temp-db`，默认使用 `local/demo.sqlite`。只启动部分模块、检查端口和切换模式的方法见[开发手册](scripts/dev/README.md)。

使用已有数据库时，更新前先[备份并核对版本](services/api/README.md#升级和恢复)。使用同一版本的服务、后台和 PAD。旧服务可能漏掉新增方案的工单、放行项目缺失的巡检单，或无法读取已调整的部门目录。

| 打开本机应用 | 用途 | 工程说明 |
| --- | --- | --- |
| [管理后台](http://127.0.0.1:3100/) | 站点与设备管理、生产日报、月度对账、工单、统计及审核 | [Studio Admin、Next.js、React、TypeScript、Tailwind CSS、shadcn/ui](apps/admin/README.md) |
| [可视化大屏](http://127.0.0.1:5173/) | 多站对比、三维设备定位、日夜光照及运营指标 | [Vite、Three.js、WebGL 2、Apache ECharts](apps/screen/README.md) |
| [PAD 现场巡检](http://127.0.0.1:5180/) | 触屏逐项填写、暂存、提交及退回补正 | [Preact、TypeScript、Vite](apps/pad/README.md) |
| [站点列表](http://127.0.0.1:8100/api/stations) | 本机 API，按授权范围返回数据 | [Python、SQLite 与 HTTP 接口](services/api/README.md) |

## 三条可复现的操作路线

新演示库带有 2026 年 10 月至 12 月的虚构日报。后台会记住当前标签页的选择。开始前请确认角色为「运行员」，站点为晴川光伏一站（虚构），月份为 2026 年 11 月。

### 1. 核对日报、月报和大屏

在「月度对账」核对 30 条日报。初始合计为 5,459,280 kWh，月计划为 5,616,000 kWh。将 11 月 1 日的发电量从 245184 改为 245203，填写虚构原因并保存。查看「修订记录」并导出 CSV。在「电量报表」和大屏选择相同站月并刷新，两端的实际发电量和文件中的电量合计应均为 5,459,299 kWh。上网电量独立计量。

可以在修订前另开一个后台标签页保留旧月报。提交修订后，从旧页导出时应收到刷新提示。即使将电量改回原数，先前的版本也已失效。

### 2. 派发巡检任务，退回补充后归档

| 操作人 | 操作与核对 |
| --- | --- |
| 后台运行员 | 在「巡检方案」选择「箱变外观巡检」，点击「生成任务」，核对版本并将计划开始日期设为 2026-11-01。结束日期留空，点击「确认生成」。 |
| PAD 巡检员 | 刷新任务，按计划日查找工单，在详情中核对完整编号。勾选「编号」「名称」，图例说明填「蓝色标记」，填写虚构巡检总结后提交审核。 |
| 后台审核员 | 在「巡检任务」核对同一工单，在「审核意见」填写退回原因，点击「退回补充」。 |
| PAD 巡检员 | 回到「任务列表」点「刷新」。打开已退回的工单，核对原答案和退回原因，补充图例说明后点「重新提交」。 |
| 后台审核员 | 点击「刷新数据」，展开两次「本次填报明细」核对补正内容，点击「审核归档」并「确认归档」。 |
| PAD 巡检员 | 回到列表先刷新，再选「已归档」。筛选只针对当前列表。详情应只读，流转记录从新到旧保留五次动作。 |

计划日期是拟执行日期。巡检执行统计按实际派单月份归属，生产任务按计划开始月份归属。统计中一张工单重复提交仍只计一次已执行。

复查历史任务时，请留意原派单项目。若页面提示缺少核对依据，请对照原派单确认项目是否齐全。已发现缺项的任务只供查阅，不能填报或审核。具体判定见[派单项目核对说明](services/api/README.md#按版本派发巡检)。

如需分账号演练，请停止演示，按[本机账号说明](services/api/identity/README.md)为一站创建运行员。在设好 `ACCOUNT_DB` 的同一终端添加审核员并启动独立的虚构业务库。

```sh
PYTHONPATH=services/api python3 -B -m identity --db "$ACCOUNT_DB" --role reviewer --stations S1
python3 scripts/dev/dev.py start --accounts "$ACCOUNT_DB" --api-port 8101 --with-pad --temp-db
```

运行员分别登录[后台](http://127.0.0.1:3100/)和 [PAD 现场巡检](http://127.0.0.1:3101/)。派单后，后台可退出并换审核员登录。两页独立登录，按完整工单号核对提交内容和附件。停止服务时会清理此次临时业务数据，保留账号库。

### 3. 核对两站访问范围

在后台角色菜单切换运行员、审核员和管理者。前两者只可访问一站，管理者可只读对照两站的设备详情、附件和电量导出。二站同期发电量为 4,094,460 kWh。要按独立身份复核，可先停止本次服务，按[本机账号说明](services/api/identity/README.md)交互创建虚构账号，再按[启动说明](scripts/dev/README.md)启动账号 API 与后台。账号站点与角色范围共同决定可访问的站点。

完成第一条路线并保留修订后，管理者在「电量报表」选「业主对照」，两站 11 月发电量合计应为 9,553,759 kWh。再选「上网年报」→「多站对照」，保留全年和全部完成情况。导出两张对照表，按站号核对 11 月的上网计划、实绩及已报天数。若报表版本已变化，请先刷新核对，再手动导出。

在大屏的「设备状态」选择「逆变器」，一站应有 4 台。点选告警设备「逆变器 03」，核对档案编号 S1-D3 及三维位置。切换到二站后，设备清单应恢复全部 8 台，上一站的详情应关闭。

## 业务模块

| 领域 | 规则和接口 |
| --- | --- |
| 站点与资产 | [站点档案](modules/sites/README.md)、[设备模型和台账](modules/assets/README.md)、[终端](modules/terminals/README.md) |
| 电量 | [计划和补录](modules/generation/README.md)、[多口径计量](modules/metering/README.md)、[月报年报](modules/reports/README.md) |
| 生产与巡检 | [生产计划](modules/production/README.md)、[巡检标准](modules/standards/README.md)、[任务统计](modules/inspections/README.md)、[缺陷处置](modules/defects/README.md) |
| 安全与培训 | [安全管理](modules/safety/README.md)、[检查项](modules/checklists/README.md)、[两票档案](modules/tickets/README.md)、[事件和工器具](modules/equipment/README.md)、[培训与证件](modules/training/README.md) |
| 管理与共享 | [组织及权限草案](modules/organization/README.md)、[站内操作记录](modules/activity/README.md)、[考核](modules/assessments/README.md)、[知识共享](modules/knowledge/README.md) |

## 验证与边界

源码归档可以启动演示。按提交验证时，请在包含目标提交的 Git 仓库中运行 `python3 -B scripts/verify/verify.py HEAD`。脚本提取独立副本，验证服务、模块、HTTP 流程、启动器、三端测试和生产构建。详细选项见[验证手册](scripts/verify/README.md)。

服务仅供本机使用。演示角色可以自由切换，无法证明用户身份。后台与 PAD 可选用本机账号模式，独立存放账号和业务数据。大屏仅使用演示服务。仅使用虚构资料，勿上传现场照片、个人信息或真实设备数据。组织授权草案不会改变实际访问权限。现场数据接入、正式电子签署、飞控、PAD 实机离线补传和生产环境高可用均需单独实施与验收。

后台第三方声明见[依赖和字体说明](apps/admin/LICENSES.md)。大屏构建生成 `licenses.txt`，PAD 附带[第三方声明](apps/pad/public/THIRD-PARTY-NOTICES.txt)。分发时应保留相关许可和署名。
