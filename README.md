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

启动器逐项报告就绪地址。按 Ctrl+C 停止本次服务并清理临时业务库。想保留虚构数据时，启动命令去掉 `--temp-db`，默认使用 `local/demo.sqlite`。只启动部分模块、检查端口和切换模式的方法见[开发手册](scripts/dev/README.md)。

使用已有数据库时，更新前先[备份并核对版本](services/api/README.md#升级和恢复)。只回退程序会使旧版按方案汇总时遗漏新建巡检方案的工单。

| 打开本机应用 | 用途 | 工程说明 |
| --- | --- | --- |
| [管理后台](http://127.0.0.1:3100/) | 站点与设备管理、生产日报、月度对账、工单、统计及审核 | [Studio Admin、Next.js、React、TypeScript、Tailwind CSS、shadcn/ui](apps/admin/README.md) |
| [可视化大屏](http://127.0.0.1:5173/) | 多站对比、三维设备定位、日夜光照及运营指标 | [Vite、Three.js、WebGL 2、Apache ECharts](apps/screen/README.md) |
| [PAD 现场巡检](http://127.0.0.1:5180/) | 触屏逐项填写、暂存、提交及退回补正 | [Preact、TypeScript、Vite](apps/pad/README.md) |
| [站点列表](http://127.0.0.1:8100/api/stations) | 本机 API，按授权范围返回数据 | [Python、SQLite 与 HTTP 接口](services/api/README.md) |

## 三条可复现的操作路线

1. **核对一站一月的电量。** 在空白演示库中选择晴川光伏一站（虚构）和 2026 年 11 月。30 条日报应合计 5,459,280 kWh，月计划 5,616,000 kWh。将 11 月 1 日的 245,184 改为 245,203，填写原因。再看月报和大屏，重新读取后应为 5,459,299 kWh。查修订历史并核对 CSV。上网电量独立计量，不能以发电量代填。
2. **巡检退回再归档。** 运行员在巡检方案内核对标准版本和计划日期后派单，在后台或 PAD 逐项填报并提交。切换到后台审核员，写明原因退回。运行员补充后重交，审核员核对两次结果并归档。派单、两次提交、退回和归档共五次动作，后续修改标准不改变这张任务的项目。
3. **核对两站范围。** 在后台角色菜单切换运行员、审核员和管理者。前两者只可访问一站，管理者可只读对照两站的设备详情、附件和电量导出。二站同期发电量为 4,094,460 kWh。要按独立身份复核，可先停止本次服务，按[本机账号说明](services/api/identity/README.md)交互创建虚构账号，再按[启动说明](scripts/dev/README.md)启动账号 API 与后台。账号站点与角色范围共同决定可访问的站点。

## 业务模块

| 领域 | 规则和接口 |
| --- | --- |
| 站点与资产 | [站点档案](modules/sites/README.md)、[设备模型和台账](modules/assets/README.md)、[终端](modules/terminals/README.md) |
| 电量 | [计划和补录](modules/generation/README.md)、[多口径计量](modules/metering/README.md)、[月报年报](modules/reports/README.md) |
| 生产与巡检 | [生产计划](modules/production/README.md)、[巡检标准](modules/standards/README.md)、[任务统计](modules/inspections/README.md)、[缺陷处置](modules/defects/README.md) |
| 安全与培训 | [安全管理](modules/safety/README.md)、[检查项](modules/checklists/README.md)、[两票档案](modules/tickets/README.md)、[事件和工器具](modules/equipment/README.md)、[培训与证件](modules/training/README.md) |
| 管理与共享 | [组织及权限草案](modules/organization/README.md)、[站内操作记录](modules/activity/README.md)、[考核](modules/assessments/README.md)、[知识共享](modules/knowledge/README.md) |

## 验证与边界

运行 `python3 -B scripts/verify/verify.py HEAD`，从 Git 提交提取独立副本，验证服务、模块、HTTP 流程、启动器、三端测试和生产构建。详细选项见[验证手册](scripts/verify/README.md)。

服务仅供本机使用。演示角色可以自由切换，无法证明用户身份。可选账号模式仅用于后台，独立存放账号和业务数据。PAD、大屏使用演示服务。仅使用虚构资料，勿上传现场照片、个人信息或真实设备数据。组织授权草案不会改变实际访问权限。现场数据接入、正式电子签署、飞控、PAD 实机离线补传和生产环境高可用均需单独实施与验收。

后台第三方声明见[依赖和字体说明](apps/admin/LICENSES.md)。大屏构建生成 `licenses.txt`，PAD 附带[第三方声明](apps/pad/public/THIRD-PARTY-NOTICES.txt)。分发时应保留相关许可和署名。
