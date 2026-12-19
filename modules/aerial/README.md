# 航巡虚构演练

仅在本机手工登记和查阅虚构样例。没有设备连接、调度指令、航线、定位、影像上传或外部投递。页面请持续展示「虚构演练」，进度和在线状态表示最后一条人工回执，无自动调度或超时推断。

## 站内接口

相对路径前缀为 `/api/stations/{sid}/aerial`。只有按日核对计划的 `GET /planning` 带查询参数。三种获授权的角色均可查询。运行员 `operator` 登记和录入回执，审核员 `reviewer` 可在任务结束后补一条处置说明，管理者 `manager` 只读。登录身份来自服务端。

- `GET /` 一次返回本站概览。空站返回 `{"stationId":"S1","simulation":true,"lowBatteryThreshold":20,"nests":[],"drones":[],"tasks":[],"alerts":[]}`。
- `GET /nests`、`GET /drones`、`GET /tasks` 分别返回当前记录数组，`GET /alerts` 返回告警及恢复数组，均按最近变更在前排列。
- 上述三类记录的 `GET /{集合}/{id}` 返回单条当前记录，`GET /{集合}/{id}/history` 返回从第 1 版到当前版的完整快照数组。每次 POST 返回对应版本的单条快照，字段与单条 GET 相同。重放可能返回旧版，写后请重读概览。
- 每条快照固定含 `stationId,simulation,id,kind,code,name,version,action,at,role,actorId,messageId`。`kind` 取 `nest/drone/task`，`action` 取 `register/bind/telemetry/receipt/review`。`at` 是服务端东八区时间，`actorId` 为服务端公开编号，演示角色为 null。仅遥测及任务进度回执有非空 `messageId`。
- 只接受示例指定的字段。编码 `code` 为 1–32 位英文字母、数字、下划线或短横线，首位字母或数字，保存为大写，本站同类唯一。名称 `name` 为 1–60 个可打印字符。备注 `note` 为 1–200 个可打印字符。文本去首尾空白。均请使用虚构名称和说明，不填真实资料及坐标。

## 可串联的调用示例

以下 N、D、T 分别代指前一步真实返回的机巢、无人机、任务 `id`。服务生成 32 位小写十六进制编号。登记无须传版本。后续写入传目标记录的当前 `version`，每次成功加一。站内任一机巢可登记多架无人机。

| POST 路径 | JSON 请求体 | 预期结果 |
| --- | --- | --- |
| `/nests` | `{"code":"N-01","name":"虚构甲巢"}` | N 第 1 版，状态 unknown |
| `/drones` | `{"code":"D-01","name":"虚构巡查机","nestId":"N"}` | D 第 1 版，关联 N |
| `/nests/N/telemetry` | `{"version":1,"messageId":"n-1","sequence":1,"online":true,"battery":85,"signal":94}` | N 第 2 版，状态 online |
| `/drones/D/telemetry` | `{"version":1,"messageId":"d-1","sequence":1,"online":true,"battery":20,"signal":80}` | D 第 2 版，状态 lowBattery |
| `/drones/D/telemetry` | `{"version":2,"messageId":"d-2","sequence":2,"online":false,"battery":null,"signal":null}` | D 第 3 版，状态 offline |
| `/drones/D/telemetry` | `{"version":3,"messageId":"d-3","sequence":3,"online":true,"battery":74,"signal":90}` | D 第 4 版，状态 online，两条告警均恢复 |
| `/tasks` | `{"code":"T-01","name":"虚构巡查","nestId":"N","droneId":"D"}` | T 第 1 版，registered |
| `/tasks/T/receipts` | `{"version":1,"messageId":"t-1","sequence":1,"status":"inProgress","progress":35,"note":"虚构进度记录"}` | T 第 2 版 |
| `/tasks/T/receipts` | `{"version":2,"messageId":"t-2","sequence":2,"status":"completed","progress":100,"note":"虚构巡查结束"}` | T 第 3 版 |
| `/tasks/T/review` | `{"version":3,"note":"虚构复核说明"}` | 审核员记录处置，T 第 4 版，仍为 completed |
| `/drones/D/binding` | `{"version":4,"nestId":"另一机巢的编号"}` | 运行员改关联，D 第 5 版，原任务仍归 N |

机巢和无人机的字段一致，机巢的 `nestId` 固定为 null。初始 `sequence` 为 0，`online,battery,signal` 均为 null，`activeAlerts` 为空。第 2 版无人机回执返回示例为

```json
{"stationId":"S1","simulation":true,"id":"D","kind":"drone","code":"D-01","name":"虚构巡查机","version":2,"action":"telemetry","at":"2026-01-01T08:00:00+08:00","role":"operator","actorId":null,"messageId":"d-1","nestId":"N","status":"lowBattery","sequence":1,"online":true,"battery":20,"signal":80,"activeAlerts":["lowBattery"]}
```

在线时电量与信号均为 0–100 的整数百分数。离线时两者必须为 null。低电演练阈值为电量 ≤20%，仅明确高于 20% 才恢复。离线保留既有低电告警，重新在线恢复离线告警。相同告警持续期间只记一条，恢复后再发生另记一条。告警 `type` 为 lowBattery 或 offline，`status` 为 active 或 recovered，未恢复时两个恢复字段均为 null。示例为

```json
{"id":"D:lowBattery:2","stationId":"S1","simulation":true,"kind":"drone","targetId":"D","type":"lowBattery","status":"recovered","openedVersion":2,"openedAt":"2026-01-01T08:00:00+08:00","recoveredVersion":4,"recoveredAt":"2026-01-01T08:05:00+08:00"}
```

任务的 `nestId,droneId` 必须为本站当前关联的一对，任务登记后固定。任务初始 `sequence,progress` 均为 0，`note,reviewNote` 均为 null。任务的稳定 `stationId,id` 及固定关联可供后续影像批次引用。完成回执示例为

```json
{"stationId":"S1","simulation":true,"id":"T","kind":"task","code":"T-01","name":"虚构巡查","version":3,"action":"receipt","at":"2026-01-01T08:10:00+08:00","role":"operator","actorId":null,"messageId":"t-2","nestId":"N","droneId":"D","status":"completed","sequence":2,"progress":100,"note":"虚构巡查结束","reviewNote":null}
```

登记后可记录 inProgress（0–99，后续须递增）或 failed（0–99）。进行中可继续报告进度、报告 completed（100）或 failed（0–99，不回退）。完成和失败后停止接收新进度，可选一次处置说明 `reviewNote`。关联有未结束任务的无人机不可改巢。改巢保留设备自身的读数和序号。

## 顺序和错误

- `sequence` 每个对象独立从 1 连续递增，仅遥测或任务进度回执占用。消息号 `messageId` 全站共享，1–64 位英文字母、数字、下划线或短横线，首位字母或数字，区分大小写。同站、同人、同目标和同一规范化内容的重传原样返回原版，不重复写入。不同内容、目标或操作者复用相同消息号返回 409。
- 400 表示字段、枚举、数值类型或范围不合要求，403 表示越站或无操作权限，404 表示本站无此对象或路径，409 表示重复编码、版本冲突、序号不连续、关联冲突、状态冲突或记录损坏。失败时显示服务返回的 `error`，冲突后刷新再处理。

## 保存与复核

站点入口在外层事务内调用 `handle(db, method, sid, tail, query, role, body, *, actor_id=None)`。模块复查站点和角色，账号模式使用传入的公开身份编号。请求体不能指定站点、角色、操作者、登记时间或记录编号。运行员按虚构任务回执如实登记，不根据机巢当前状态推断任务进度。审核员仅记录事后说明。

`initialize(db)` 幂等创建两个独立表，旧库初始为空。`aerial_records` 保存站内对象的当前版本、编码和逐版累计摘要。`aerial_history` 按站内写入顺序保留规范化输入及各版快照。两表与公共操作记录由调用方在同一写事务中提交，重放不写入。告警和恢复从历次有效回执生成，重新启动无需补写。相同秒内的次序按站内写入顺序确定。

`check_restore(db)` 只读重放所有站点的记录，核对站点登记、当时的机巢关联、连续版本和序号、状态转换、告警、操作者、时间、快照及当前摘要。已停用演练站仍保留历史。成功返回 `None`，不一致抛出 `domain.Problem(409, "航巡演练记录、关联或回执历史不一致")`。本机查阅和录入也重放本站历史。若某站记录破损，本站航巡演练暂停读写，其他站独立处理。此设计用于手工登记的小规模样例，未验证高频接入容量。两张表和外部证据同时缺失时，单凭剩余记录无法证明完整性。恢复前应独立留存对应版本的可信快照和清单。

从仓库根目录运行以下命令，使用内存和临时 SQLite 库核对虚构样例。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest discover -s modules/aerial -v -b
```

## 设备次序模板、日期计划与到点回执

以下是新增接口，沿用站点前缀和虚构标识。原 `GET /` 的集合不变。查询供已授权三种角色使用，新增 POST 仅限运行员。没有自动执行，所有日期均为人工选定的演练日期。设备次序仅引用本站虚构设备编号，无坐标或控制参数。

### 按日查询

`GET /planning?date=2028-02-29` 要求且仅接受一个真实日历日期，格式为 YYYY-MM-DD。返回示例如下，已省略的记录集合以空数组示意。

```json
{"stationId":"S1","simulation":true,"date":"2028-02-29","devices":[{"id":"S1-D1","name":"逆变器 01","type":"逆变器","model":"DEMO-01"}],"templates":[],"plans":[],"due":[]}
```

- `devices` 是可选目录。`templates`、`plans` 为当前版本数组。两类集合均可单独 GET `/templates` 或 `/plans`、`/{集合}/{id}` 及 `/{集合}/{id}/history`。历史按版本升序排列。
- `due` 列出当前启用且在指定日到期的计划，包含已登记和暂不可登记的项。每项为 `{planId,planVersion,date,status,taskId,reason}`。状态为 `ready`（可登记）、`registered`（已登记，taskId 为已有任务编号）或 `blocked`（关联或设备已变化，reason 提供提示）。无任务时 taskId 为 null，无阻断时 reason 为 null。按 planId 关联 plans 查看名称、设备次序和机巢，按 taskId 回原任务查看进度。历史任务不随计划改动或停用而消失。
- 新快照均含原公共字段，`kind` 增加 `template/plan`，`action` 为 `register/revise`，`sequence` 为 0，`messageId` 为 null。模板和计划首次登记版本为 1。改版保留编号与编码，传当前 version 及其余完整字段，返回新版本。只有计划生成任务和到点写入使用既有 `task` 类型的 `register/receipt` 动作，公共操作记录据此登记。

### 可串联的写入

R、P、N、D、T 分别代指已有模板、计划、机巢、无人机、任务的实际编号。请求只含示例字段，响应是单条快照。

| POST 路径 | JSON 请求体 | 返回 |
| --- | --- | --- |
| `/templates` | `{"code":"R-1","name":"虚构甲组次序","deviceIds":["S1-D1","S1-D3"]}` | R 第 1 版 |
| `/plans` | `{"code":"P-1","name":"虚构隔日巡查","templateId":"R","templateVersion":1,"nestId":"N","droneId":"D","schedule":"interval","startDate":"2028-02-27","endDate":"2028-03-04","intervalDays":2,"enabled":true}` | P 第 1 版 |
| `/plans/P/tasks` | `{"version":1,"date":"2028-02-29","code":"T-0229","name":"虚构当日巡查"}` | T 第 1 版，计划版本不变 |
| `/tasks/T/arrivals` | `{"version":1,"sequence":1,"messageId":"arrival-1","deviceId":"S1-D1","note":"虚构首个设备到点"}` | T 第 2 版，进度 49 |
| `/tasks/T/arrivals` | `{"version":2,"sequence":2,"messageId":"arrival-2","deviceId":"S1-D3","note":"虚构第二个设备到点"}` | T 第 3 版，进度 99 |
| `/tasks/T/receipts` | `{"version":3,"sequence":3,"messageId":"finish-1","status":"completed","progress":100,"note":"虚构巡查完成"}` | T 第 4 版，可供影像登记读取 |
| `/templates/R/revisions` | `{"version":1,"name":"虚构调整次序","deviceIds":["S1-D3","S1-D1"]}` | R 第 2 版，待引用新版的计划须人工改版 |
| `/plans/P/revisions` | `{"version":1,"name":"虚构单次巡查","templateId":"R","templateVersion":2,"nestId":"N","droneId":"D","schedule":"once","startDate":"2028-03-06","endDate":"2028-03-06","intervalDays":null,"enabled":true}` | P 第 2 版 |

- 模板的 `deviceIds` 选取本站目录内 1–99 个不同设备，保证每次到点的整数进度都能递增。快照另带按次序排列的 `devices`，每项含 id、name、type、model。计划保留所选模板的 `templateId,templateVersion,templateName,deviceIds,devices`、无人机最近一次关联时的 `bindingVersion` 和请求中的计划字段。当前机巢和无人机须匹配。改巢再改回、模板改版或所选设备档案变化都会阻止新登记，单纯更新遥测不影响计划。可仅停用原计划或核对后改版。
- `once` 起止同日且 intervalDays 为 null。`interval` 从 startDate 开始每 1–365 天到期一次，含起止日且不晚于 endDate。停用请改版传 enabled=false。人工登记须传当前计划 version。每站同一计划同一日期最多一张任务，跨版本也不重复。同人同内容重试返回初次登记的任务快照，其余重复或变更冲突返回 409。
- 计划任务含原任务全部字段，额外含 `planId,planVersion,plannedDate,templateId,templateVersion,templateName,deviceIds,devices,visitedDeviceIds,arrivedDeviceId`。初始 visitedDeviceIds 为 []，每次按固定次序追加一个设备编号。仅当次到点的 arrivedDeviceId 非空。到点与进度回执共用任务版本、连续 sequence 和全站消息号。到点时状态为 inProgress，进度为向下取整的 99 × 已到数 / 设备总数。到齐后用原回执登记 completed，未结束也可按原规则登记 failed。计划任务不接受普通 inProgress 跳步。终态禁止再到点。旧手工任务无这些新增字段，保留原进度流程。
- 日期查询中 `due[].planVersion` 是当前计划版本。已有任务和报告的 `planVersion` 是登记时的版本。例如日期列表显示 V3 时，原来的 V1 任务仍按 V1 核对。请按 `taskId` 查看原任务。
- 任务生成后，计划改版或停用均不改动原次序。任务设备的编号、名称、类型或型号与登记时不符时，暂停接受新到点，可按实际演练结果登记失败。已完成的任务仍可通过影像及报告模块读取。供影像登记与恢复核对使用的 `completed_tasks(db, sid)` 对计划任务返回 `id,code,name,deviceIds`，设备范围为任务登记时的快照。手工任务仍仅返回 `id,code,name`。

本次复用两张原表，不改库结构，不补写老任务。离线核对按站内写入顺序重建每一版模板、计划、当期任务、到点及最终状态，使用当时保存的设备档案。日期查询、重启和恢复检查都不会创建任务。
