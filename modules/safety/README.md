# 电力云平台 · 安全检查与隐患治理

所有示例均为虚构。前缀为 `/api/stations/{sid}/safety`，POST 和 PUT 使用 JSON。演示模式传入 `X-Demo-Role`，本机账号模式使用[统一登录](../../services/api/README.md)并按角色和账号站点交集授权。操作员 `operator`、复查人 `reviewer` 限 S1，`manager` 可只读 S1 和 S2。服务统一校验站点并管理事务。除 CSV 下载外返回 JSON，出错返回 `{"error":"说明"}`。

## 检查和隐患

| 请求 | 用途 |
| --- | --- |
| GET /inspections、GET /hazards | 列表，按登记顺序倒序，默认全部日期 |
| GET /inspections/{id}、GET /hazards/{id} | 单条含完整历史 |
| POST /inspections | 操作员制订检查计划 |
| PUT /inspections/{id} | 操作员修订尚未执行的检查计划 |
| POST /inspections/{id}/actions | 操作员执行 `execute`，复查人归档 `archive` |
| POST /hazards | 操作员独立上报或关联检查登记、指定责任人和期限 |
| GET /hazards/import | 下载本站独立隐患登记虚构样表 |
| POST /hazards/import | 本站运行员预检或整批登记独立隐患 |
| PUT /hazards/{id} | 操作员调整待整改或已退回隐患的责任人和期限 |
| POST /hazards/{id}/actions | 操作员提交整改 `submit`，复查人退回 `return` 或验收销号 `archive` |

列表可传 `status`、`project`（项目部精确匹配）、`q`（编号、项目部、检查单位、检查人、内容、结果、位置、责任人或整改说明，子串匹配）、`month=2026-11` 或 `week=2026-W45`。时间筛选按实际检查日，待执行时按计划日，隐患按发现日。隐患可传 `inspectionId` 查询某次检查下的所有隐患，如 `GET /hazards?inspectionId=S1-I1&status=registered`。

仅 `GET /hazards` 还支持以下可选条件。与上述条件取交集，保留原列表顺序及完整记录，未命中返回 `[]`。

| 参数 | 匹配规则 |
| --- | --- |
| `foundFrom`、`foundTo` | 按发现日 `foundDate` 限定。原周、月条件仍按发现日计算。 |
| `closedFrom`、`closedTo` | 按复查销号时间 `archivedAt` 的东八区日期限定。只匹配已销号且日期可确定的隐患。整改期限、各次提交、退回或改派时间不作替代。 |
| `location` | 只在位置中查找，不区分大小写。`%`、`_`、`*` 等按普通文字匹配。 |
| `owner` | 与当前责任人全称相等，区分大小写。改派前的责任人保留在历史中。 |

日期用 `YYYY-MM-DD`，可只传起点或终点，含起止当天。历史销号时间带时区时换算到东八区，无偏移时按东八区读取。仅在指定对应条件时排除该字段缺失或无效的历史记录。每项只传一次，去除首尾空白后不能为空，位置和责任人各最多 1000 个字符。日期无效、同组起点晚于终点或参数错误返回 400。

例如 `GET /hazards?month=2026-11&closedFrom=2026-12-01&closedTo=2026-12-01` 查询 11 月发现、12 月 1 日复查销号的隐患。周月报、报表导出及检查列表不接受这些附加条件。

单条写入成功返回处理后的记录，字段和列表项、详情一致。

- 共有字段为字符串 `id,stationId,project,status`、整数 `version`、归档时间 `archivedAt`（未归档为 null）以及按版本递增的 `history:[{action,role,at,note}]`。时间带 `+08:00`。每次动作版本加一，最新版本等于历史条数。
- 检查另有 `unit,content,plannedDate,checkedDate,result`。初始 `checkedDate` 为 null、`result` 为空串。状态从 `planned` 到 `executed` 再到 `archived`。
- 隐患另有 `inspectionId,location,description,owner,foundDate,dueDate,rectification`。独立上报的 `inspectionId` 为 null。`rectification` 初始为空串，提交后保留最新整改说明。状态从 `registered` 到 `submitted`，复查通过后为 `archived`。退回变为 `returned`，再次提交方可复查。
- 日期用 `YYYY-MM-DD`，检查日与发现日不能晚于今天，期限不能早于发现日。文本去除首尾空白，输入上限 1000 个字符。项目部可省，归档时说明可省。其余动作说明必填。
- 参数错误返回 400，越权 403，资源不存在或编号属于另一站 404，版本过期、动作顺序错误或关联隐患未全部销号时归档检查返回 409。冲突后重新获取详情。

### 虚构演示自述

- 检查的 `execute` 可分别选填 `problemCount`（发现问题项数）、`rectifiedCount`（整改项数）。只接受可准确表示的非负整数，实填 0 保留。两项独立，不依据检查结果、关联隐患或销号数量补值。
- 隐患的 `submit` 可选填 `completedAt`（实际完成时间）。使用北京时间 `YYYY-MM-DDTHH:mm[:ss]`，可带 `+08:00`，不得早于发现日或晚于提交时刻。保存到秒，带东八区偏移。退回后仍可查看上次自述，新一次提交留空时，当前值为空，上次填写仅保留在历史中。自述不触发复查或销号。
- 省略字段或传 `null` 表示未填。实填值在当前记录和本次动作的 `history` 中分别保留，沿用原权限、状态和版本条件。旧记录没有相应字段时不补写。

## 独立隐患 CSV 导入

本站有查询权限的角色可下载样表。仅本站 `operator` 可预检和确认。两个请求都使用 `/hazards/import`，不带查询参数。以下是虚构演示格式。

```csv
站点编号,项目部,隐患位置,隐患内容,整改责任人,发现日期,整改期限
S1,示例一部（虚构）,示例区A（虚构）,标识字迹模糊（虚构）,示例组A（虚构）,2026-11-30,2026-12-05
S1,示例一部（虚构）,示例区B（虚构）,资料标签缺失（虚构）,示例组B（虚构）,2026-12-01,2026-12-06
```

- UTF-8，可带 BOM。文件原文含 BOM 最多 16384 字节，固定首行和列序，1 至 20 条非空数据行。七列均必填，站点编号须与请求站点相同。发现日期不得晚于东八区今天，整改期限不得早于发现日期。
- 仅使用虚构信息。隐患位置、整改责任人分别限 `示例区<代号>（虚构）`、`示例组<代号>（虚构）`，代号为 1 至 12 位大写英文字母或数字。无效位置及责任人不会回显。项目部和内容为自由文本，请勿填写真实姓名、地址或现场资料。
- 本站同项目部、位置、内容和发现日期视为同一隐患。比较时忽略首尾空白及换行符格式差异。文件内重复行全部标错，已有独立或关联隐患均参与查重，改派、延期或销号后仍然有效。

1. 用 POST 发送 `{csv,preview:true}`，返回 `{stationId,total,valid,invalid,rows,previewId}`。每行含 `line,stationId,project,location,description,owner,foundDate,dueDate,errors`，行号按记录起始物理行计算。预检不写库。空文件、空表、表头不符、CSV 解析失败或超限返回 400。行错误返回 200，`previewId` 为 null，修正后重新预检。
2. 全部通过后用 POST 发送 `{csv,preview:false,previewId,requestId}`。保留原文、BOM 和换行，`requestId` 为 1 至 128 位英文字母、数字、短横线或下划线。同站同号同内容重试返回首次成功的快照。文件或站点与预检不符、请求号已用于其他文件、预检后出现重复等冲突返回 409，整批不写入。
3. 成功返回 `{stationId,imported,hazards}`。按文件顺序返回完整记录，初始状态 `registered`、版本 1、`inspectionId` 为 null。通过 `GET /hazards/{id}` 获取最新进展。原检查关联保持不变。以上样表在空白业务时段会使 2026-W49 发现数增加 2，11 月和 12 月各增加 1，检查、整改提交、退回和销号次数不变。

初始化只为导入增建模块回执表 `safety_hazard_imports`，保留同站请求号、摘要及登记结果，不保存原文件。确认在服务写事务中复核并保存整批隐患和回执，单行失败会撤销整批，旧版安全记录沿用原结构。

## 计划修订与隐患改派

两种 PUT 均需当前正整数 `version` 和非空 `reason`。仅提交变化字段即可，未传字段保持原值。未发生实际变化或包含不可修改字段返回 400。成功返回更新后的单条详情，状态不变，版本加一。后续操作使用新版本。

| 允许的状态 | 可改字段 | 虚构请求示例 |
| --- | --- | --- |
| 检查 `planned` | `project,unit,content,plannedDate,inspector` | `{"version":1,"reason":"班次调整（虚构）","plannedDate":"2026-11-05","inspector":"示例甲（虚构）"}` |
| 隐患 `registered` 或 `returned` | `owner,dueDate`，期限不得早于发现日 | `{"version":3,"reason":"责任调整（虚构）","owner":"示例乙（虚构）","dueDate":"2026-11-10"}` |

新建检查也可填写 `inspector`。检查人和项目部可用空串清除，人员字段为演示文本。执行后计划锁定，待复查或已销号的隐患不能改派。已退回的隐患改派后仍须重新提交，原整改反馈与退回说明保留。无删除接口。

修订历史的 `action` 为 `revise`，改派为 `reassign`。每次在 `history` 末尾追加操作角色、东八区时间、原因 `note`、变更后的 `version`，以及该行全部可改字段的 `before`、`after` 快照。旧记录可无检查人，首次修订时原值按空串列示。旧历史保持原样，缺少版本字段时按数组位置从 1 起算。

验收时可先修订计划，用旧版本执行应返回 409。换新版本执行后，再修订也应返回 409。登记隐患、提交整改、复查退回后改派，核对周报和月报计数不变。修订与改派不计为检查、发现、整改提交、退回或销号，后续动作按实际历史版本下钻。

## 示例与验收

1. 用 operator 请求 `POST /inspections`，传 `{"project":"示例三部（虚构）","unit":"检查组（虚构）","content":"标识检查（虚构）","plannedDate":"2026-11-03"}`。保存返回的检查编号 I，初始版本为 1。
2. 请求 `POST /inspections/{I}/actions`，传 `{"action":"execute","version":1,"checkedDate":"2026-11-04","note":"标识需更新（虚构）"}`。检查版本变为 2。
3. 请求 `POST /hazards`，将下方 I 替换为检查编号，保存返回的隐患编号 H。关联时继承检查的项目部与实际检查日。独立上报时去掉 `inspectionId`，传 `"foundDate":"2026-11-04"`，可另传 `project`。

```json
{"inspectionId":"I","location":"示例区（虚构）","description":"标识模糊（虚构）","owner":"示例组（虚构）","dueDate":"2026-11-08"}
```

4. 此时 reviewer 对检查归档应返回 409。依次向 `POST /hazards/{H}/actions` 发送以下请求。

| 角色 | 请求体 | 预期状态、版本 |
| --- | --- | --- |
| operator | `{"action":"submit","version":1,"note":"已更换（虚构）"}` | submitted 2 |
| reviewer | `{"action":"return","version":2,"note":"请补充复核记录（虚构）"}` | returned 3 |
| operator | `{"action":"submit","version":3,"note":"已补充复核记录（虚构）"}` | submitted 4 |
| reviewer | `{"action":"archive","version":4,"note":"复查通过（虚构）"}` | archived 5 |

5. 用 reviewer 向 `POST /inspections/{I}/actions` 传 `{"action":"archive","version":2}`。确认检查归档、隐患历史保留两次提交与退回理由，已归档检查无法再登记隐患。切换 manager 确认只读和分站结果。

## 周月统计

`GET /stats?week=2026-W45` 按 ISO 周一至周日统计。`GET /stats?month=2026-11` 按自然月统计。二者互斥，可传 `project`。默认 2026-11，模块根路径同样返回统计。初始 S1 周报示例如下。

```json
{
  "stationId": "S1", "periodType": "week", "period": "2026-W45",
  "startDate": "2026-11-02", "endDate": "2026-11-08",
  "inspectionCount": 1, "hazardCount": 1, "submissionCount": 0,
  "returnCount": 0, "closedCount": 0, "openAtStart": 0, "openAtEnd": 1
}
```

检查次数按实际检查日，发现数按隐患发现日。提交次数（含重提）、退回次数和销号数按服务记录的动作时间分别计入发生期。期末未销号数等于期初未销号数加发现数减销号数。业务日按东八区，区间含首尾。未结束周期仅反映已录入记录。补录历史发现日会更新对应期间的统计。

### 按项目列示周月报

`GET /project-report` 必传 `week=YYYY-Www` 或 `month=YYYY-MM`，可用 `project` 精确筛选。返回站点、周期、起止日、`organization`、`rows` 和 `snapshot`。本站本期有检查、隐患统计、发生事件或明确细分工作票的项目各占一行。只有项目名与本站档案明确的所属项目一致时才显示生产部。按 `productionDepartment` 筛选时仅取该项目，若同时传项目名须一致。未填项目的安全记录单列。

- 检查人员、问题项数和整改项数按检查项目部与实际检查日汇总。后两项各自只加已填自述，分别返回 `problemCount` 和 `rectifiedCount`，均无人填报时各自为 `null`。另列各项已填的检查次数 `problemReports`、`rectifiedReports`，可与实检总次数对照。原关联隐患及其中本期复查销号仍独立计数。
- `hazardCompletions` 按隐患项目部和最近一次提交自述的东八区完成日取本期编号与时刻，缺值不列。与发现、提交、销号时间独立。项目周月报 CSV 追加两项已填检查次数和完成时间明细，当前隐患清单另列自述时刻。原七项统计、明细和原版导出维持原口径。
- `eventCounts` 仍按发生日和事件类型列示。独立的 `accidentCounts` 只统计同项目同期间当前事件明确填写的事故自述，无登记的类别留空，不作正式事故认定。
- `ticketCounts` 按归档日含首尾，含作废留档。仅计明确登记项目及对应细分票种的工作票，同站同编号一次。每类给出总数、已判定数、合格数和百分比。合格率按合格份数除以明确填报是或否的份数计算，保留两位小数。没有对应档案的种类显示“未采集”，有票但无判定时合格数和合格率为 `null`，显示“未提供”。完成时间、业务状态及备注不参与判定。

`GET /project-report/export` 使用相同周期和生产部范围。导出全部项目时带查询的 `snapshot`，单个项目时带该行的 `snapshot` 和 `project`，未填项目部的行改用 `unassigned=1`。生产部归属、事故自述统计和细分票据来源纳入原有行版本，来源变化后需重新查询。CSV 保留既有七项统计，并在末尾列出各票种合格、已判定、判定未提供份数及统计口径。

### 按查询时的版本下载

在 `GET /stats` 传 `includeSnapshot=1`，统计和下载所需的明细在同一个读事务中读取。响应增加 `snapshot`，值为 64 位小写十六进制字符串。周、月使用相同规则。

| 范围 | 查询示例 | 下载示例 |
| --- | --- | --- |
| 全站 | `/stats?week=2026-W49&includeSnapshot=1` | `/export?week=2026-W49&includeTicketDetails=1&snapshot={snapshot}` |
| 项目部 | `/stats?month=2026-11&project=示例一部（虚构）&includeSnapshot=1` | `/export?month=2026-11&project=示例一部（虚构）&snapshot={snapshot}` |

全站响应另含 `overview`，等同于用本期起止日请求 `/overview?from=…&to=…&includeTicketDetails=1`。票据仍按归档日归属，下载使用含完成时间的 17 列格式。选择项目部时只查检查和隐患七项，响应不含 `overview`，下载保留 16 列。

下载时将 `{snapshot}` 替换为查询返回的值。服务核对站点、周期、项目部、列范围、实际明细及来源版本。汇总数相同，明细或版本也可能已变化。快照为空、重复或格式无效返回 400。范围不符或记录已变化返回 409，请重新查询并核对后再点击下载。快照不保存历史文件。

省略 `includeSnapshot` 或传单个 `0` 仍仅返回原七项统计及周期、站点字段。未传 `snapshot` 的导出沿用原行为，按下载时的记录生成。全站同版查询遇到巡检流转资料不完整时，沿用本站概览的 409 提示，项目部报表仍可独立使用。

### 安全检查与隐患明细

`GET /stats/details?week=2026-W45&metric=inspectionCount` 沿用统计的周期和可选 `project` 条件。必填的 `metric` 可选上例中从 `inspectionCount` 到 `openAtEnd` 的七个计数字段。返回每个计数对应的记录，示例如下。

```json
[
  {"kind":"inspections","id":"S1-I1","title":"标识清晰度检查（虚构）",
   "date":"2026-11-03","status":"executed","project":"示例一部（虚构）","version":2}
]
```

按 `/{kind}/{id}` 回查安全检查或隐患。状态取当前值，提交、退回和销号明细用当次动作日期与版本，其他指标用当前版本。期初、期末未销号按对应时点判断，明细展示原发现日。项目部缺失以空串返回，仅计入本站全部项目。

### 本站概览

将统计的 `startDate`、`endDate` 作为 `from`、`to`。例如 `2026-W49` 跨越两个月，完整查询为 `GET /overview?from=2026-11-30&to=2026-12-06`。初始 S1 示例为

```json
{
  "stationId":"S1","from":"2026-11-30","to":"2026-12-06","events":[],
  "tickets":[{"id":"S1-W-20261205","title":"设备图册整理（虚构）","date":"2026-12-05","type":"work"}],
  "inspections":[]
}
```

| 数组 | 数量与业务日期 | 以 `/api/stations/{sid}` 为前缀回查 |
| --- | --- | --- |
| `events` | 不安全事件发生日，标题为事件描述 | `/equipment/events/{id}` |
| `tickets` | 工作票 `work`、操作票 `operation` 各按归档日计档案数，含作废留档 | `/tickets/{id}` |
| `inspections` | 生产巡检任务首次派发日，每单一次，计划、更新、归档日期不影响归属 | `/inspections/{id}/history` |

事件与巡检每行含 `id,title,date,status`，展示当前状态。三组各自按业务日倒序、同日编号升序。概览的巡检派发和安全生产检查 `inspectionCount` 分开统计。仅列本站已存记录，历史库缺少相应来源表或无匹配记录时返回空数组。档案数量不代表有效票数、审批结果或执行率。

概览须提供两个日期，可选 `includeTicketDetails`。日期逆序、空值、重复或多余参数（包括 `project`）返回 400。本站概览包含无项目归属记录。筛选具体项目部时仅使用检查与隐患统计，不合并全站概览。

巡检派发以首条派发记录的东八区业务日确定归属。旧文字工单没有计划日期、方案版本、逐项答案或照片时，仍按完整的流转记录统计。

- 本站有工单无法确认首次派发日期时，`GET /overview` 和全站周报、月报的 `GET /export` 返回 409，提示核实巡检流转资料。计划日期、提交或归档时间不能代替派发日期。
- 能确认派发日时，仅核验区间内工单的完整流转。发生动作缺失、版本或当前状态不符时，该区间返回 409，其他区间和其他站点仍可查询。接口不改写原始工单，不返回部分统计或 CSV。
- 检查与隐患七项的 `GET /stats`、`GET /stats/details` 和指定项目部的 `GET /export` 独立计算，仍可使用。

### 两票归档明细

`GET /overview?from=2026-11-30&to=2026-12-06&includeTicketDetails=1` 为每个 `tickets` 条目添加项目部 `project`、状态 `status` 和完成时间 `completedAt`。事件与巡检字段不变。以下是虚构样例中 S1 的该周票据。

```json
[{"id":"S1-W-20261205","title":"设备图册整理（虚构）","date":"2026-12-05","type":"work",
  "project":"示例一部（虚构）","status":"voided","completedAt":null}]
```

- `date` 仍为归档日，含区间首尾，按归档日倒序、同日编号升序。已归档 `archived` 和已作废 `voided` 均计入档案数。归档日与完成时间可跨周、跨月。
- 详情与[两票档案](../tickets/README.md)共用本站只读查询。作废票没有完成时间。无补充资料的旧档案沿用原归档状态，项目部和完成时间为 null，不按站点、票号或归档日推算。历史库缺少归档表时返回空票据数组。
- 要另核有明确完成时间的票据，用报告起止日请求 `GET /api/stations/{sid}/tickets?completedFrom=2026-11-30&completedTo=2026-12-06`。导出时使用 `/tickets/export` 配同一条件及 `includeDetails=1`。不加归档月份或日期，避免取两种时间条件的交集。S1 示例在该周完成的是 11 月 30 日 23:59:59 完成、12 月 18 日归档的操作票 `S1-O-20261218`。该票计入 12 月归档数。

### 导出和核对

`GET /export?week=2026-W49` 或 `GET /export?month=2026-11&project=示例一部（虚构）` 返回带 UTF-8 BOM 的 CSV。先列汇总，再列各项明细。全站为七项检查与隐患指标加四项概览，指定项目部只列七项。同一记录可以贡献不同指标，按单个指标核对行数。

`GET /export?month=2026-11&includeTicketDetails=1` 在全站 CSV 末尾追加第 17 列「票据完成时间（东八区）」。票据行的「业务日期」仍为归档日，「当前状态」显示「已归档」或「已作废」，「记录项目部」取票据档案。完成时间保留秒和 `+08:00`。票据的项目部或完成时间未知时写「未记录」，汇总及其他明细的新增列留空。指定项目部时即使传 1 也只导出原七项、16 列。

仅 `/overview`、`/export` 支持单个 `includeTicketDetails=0` 或 `1`，其余取值及重复参数返回 400。省略或传 0 保持原四字段票据及 16 列 CSV。默认导出的票据「当前状态」为空，「记录项目部」保留原文「来源无项目部字段」。

在新建的虚构演示库中，核对 S1 的 2026 年 11 月。概览应有三起不安全事件、两份工作票档案和两份操作票档案。安全生产检查为一次，巡检派发以实际记录为准。切到跨月周核对 12 月 5 日的档案，再筛选具体项目确认导出排除了全站概览。

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。
