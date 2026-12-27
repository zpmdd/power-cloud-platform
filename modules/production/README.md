# 电力云平台 · 生产计划任务

本机演示使用虚构的计划、执行项、站点和填报数据。每站预置两份可维护的生产方案，每份定义一项工作及其执行项。操作员可以单笔直接下达、批量预览后确认下达，也可以选择提请执行前预审。未执行时可调整工单计划。执行结果提交后，审核员可退回补充或归档。工单保留 assigned、submitted、returned、archived 四种状态，不自动排期。

## 接口

前缀为 `/api/stations/{sid}/production`。巡检使用站点下独立的 `/plans` 和 `/tasks`，两类 ID 和工单不可混用。演示模式用 `X-Demo-Role` 指定角色。本机账号模式通过[统一服务](../../services/api/README.md)登录，按角色与获授权站点的交集访问。在两个预置站中，操作员 `operator` 和审核员 `reviewer` 的角色范围为 S1，管理者 `manager` 只读 S1 和 S2。演示模式还支持[启用中的虚构测试站](../sites/README.md)，各角色沿用本站办理权限。共用项目部的不同站点也按站点隔离。

| 请求 | 参数及返回 |
| --- | --- |
| GET 前缀本身 | 返回 `{stationId, plans, tasks, plansSnapshot, newPlanApproval, batchApproval, workTaskSupport}`，每个方案的整数 `version` 用于修改及下达，`plansSnapshot` 用于核对整份方案目录 |
| GET `/plans` | 按 ID 排序的方案数组，可按 `category`、`q` 查询。非空说明以 `description` 返回 |
| GET `/plans/export` | 下载本站方案清单 CSV，与方案查询使用相同筛选和顺序，可传 `snapshot` 核对方案目录版本 |
| GET `/plans/{id}` | 单个方案，字段为 `id, stationId, name, title, category, cycle, months, items` 和可选 `description` |
| POST `/plans` | operator 新增方案，返回带 `version` 的完整方案 |
| PUT `/plans/{id}` | operator 提交完整可编辑字段或单条 `workTask`、当前 `version` 和必填 `reason`，返回新版方案 |
| GET `/plans/{id}/history` | 按版本升序返回 `[{version, role, at, reason, plan}]`，plan 为当时的完整方案 |
| GET `/requests`、`/requests/{id}` | 本站执行前预审申请数组或单条申请，含历次计划、审核意见及通过后生成的工单编号 |
| POST `/requests` | operator 提请执行前预审，返回申请 |
| POST `/requests/with-plan` | operator 在同一事务内新增可复用方案并提请预审，返回 `{plan, request}` |
| POST `/requests/{id}/actions` | reviewer 通过或退回，operator 修改后重提，均返回最新申请 |
| POST `/requests/review` | reviewer 对本站一组待预审申请统一通过或退回，整批生效 |
| GET `/requests/review/{requestId}` | reviewer 按本次批量预审的请求标识读取办理时的回执 |
| GET `/tasks` | 任务数组，后下达的排在前面。支持 `project, category, q, planId, status, year, month` |
| GET `/tasks/{id}` | 单个工单，包含下达时的执行项、最新填报和完整历史 |
| POST `/tasks` | operator 单笔下达。发送 `{"planId":"S1-PP1"}`，可选 `planVersion`、`project`、`requestId` 及成对的 `startDate`、`endDate`。返回工单 |
| POST `/dispatch` | operator 预览或批量下达。返回 `{tasks:[...]}`，顺序与请求一致 |
| GET `/dispatch/import` | 仅本站 operator 下载生产任务直接下达虚构样表 |
| POST `/dispatch/import` | 仅本站 operator 预检 CSV 或确认整批下达 |
| PUT `/tasks/{id}` | operator 仅可调整未执行工单的计划日期。返回最新工单 |
| POST `/tasks/{id}/actions` | 无图提交、退回或归档。发送 `action, version, note`，提交时可带 `itemResults`。返回更新后的完整工单 |
| POST `/tasks/{id}/submissions` | operator 带图提交。沿用 `action=submit, version, note, itemResults`，另传 `photos`。返回含本次提交记录的完整工单 |
| GET `/tasks/{id}/photos/{pid}` | 有本站任务查看权限的角色按原提交记录取 PNG 或 JPEG 原件，不接受查询参数 |
| POST `/review` | reviewer 批量复核执行结果，归档或退回。返回 `{tasks:[...]}`，顺序与请求一致 |

列表筛选按条件交集处理，未选条件直接省略。每个参数只传一次。方案查询的 `q` 匹配当前方案名称、任务标题或方案说明的子串。工单查询的 `q` 仍匹配派发时的方案名称或任务标题。`category`、`planId`、`status` 精确匹配。`year` 和 `month` 按计划开始日期筛选，例如 `GET /tasks?year=2026&month=2026-11&status=submitted`。无匹配结果返回 `[]`。

写入使用 JSON。成功直接返回对象，失败返回 `{"error":"说明"}`。参数错误返回 400，越权返回 403，本站找不到方案或任务返回 404。版本或状态冲突、本站方案重名、同一请求号用于不同下达内容均返回 409。遇到版本冲突时，重新读取数据并核对变更。

## 方案内工作任务

生产概览的 `workTaskSupport: true` 表示支持方案内独立任务。主任务仍用方案顶层字段，追加任务在带版本的方案及版本历史中以 `workTasks` 数组返回。旧版缺省表示只有主任务。旧的方案列表、单个方案查询、CSV 导入和批量下达继续使用主任务。

运行员可向 `PUT /plans/{id}` 提交 `{version, reason, workTask}`。工作任务必填 `title, category, cycle, months, items`，沿用主任务的月份和执行项校验。新增时省略任务编号，返回方案中最后一项含服务分配的 `id`。修改时带该项的 `id` 和完整任务内容。修改主任务仍用旧的整份方案请求，保留已追加任务。每次保存生成一个完整方案新版本，待审申请沿用原方案版本核对规则。没有独立删除操作。

工作任务下达页可在原单次 `POST /tasks` 含 `work` 的请求顶层传 `workTaskId`，同时传原方案编号、版本、本站项目部和计划日期。沿用直接下达确认，按所选任务核对执行月份，保留该任务必填项，临时执行项只追加。工单与首次下达记录保存原方案版本和所选任务编号。未指定编号时仍取主任务。执行前预审入口仅使用主任务，单次下达不会替申请办结预审。

## 项目部与历史记录

新派工单的 `project` 取自本站只读档案，和 `GET /api/stations/{sid}/sites` 的项目部一致。首次下达事件和工单顶层保存同一份快照。调期、执行、退回、归档或档案后续变化均不改变它。

- 单笔下达、批量下达、CSV 预检及确认、选已有方案提请预审和退回后重提均可在请求体顶层带 `project` 供校验，批量下达的明细也可单独带。新建方案并送审时必须传 `project`。服务按已授权站点确定项目部。传入的值须与本站档案完全一致，否则整批拒绝。
- 批量预览的每张工单和 CSV 预检报告顶层返回 `project`。确认时可回传预览中的值。文件仍用原五列表头。相同请求重试应沿用原请求体和请求标识，已成功派单直接返回原回执。
- 预审提请和每次重提都记录提交时的项目部。申请顶层显示最新一次提交的值，退回和通过记录沿用当次提交的快照。审核动作不传项目部。通过时生成的新工单单独记录实际派发时的项目部。
- `GET /tasks?project=示例一部（虚构）` 按工单保存的项目部全称精确查询，可与状态、月份等条件组合。参数按 URL 编码传入。未传时包含旧单。旧工单、原回执和未重提的旧申请可能缺少 `project`，按“未记录”展示，不用当前档案补全。

## 方案与填报

新增时提交六个必填字段，可附 `description`。如下虚构示例可直接提交至 `POST /plans`。

```json
{
  "name": "资料核对计划（虚构）",
  "description": "按月汇总虚构资料的份数和介质。",
  "title": "汇总生产资料",
  "category": "资料整理",
  "cycle": "逐月",
  "months": [11, 12],
  "items": [
    {"id": "files", "type": "integer", "label": "份数", "min": 0, "max": 100},
    {"id": "format", "type": "choice", "label": "介质", "options": ["纸质", "电子"]}
  ]
}
```

方案名称站内唯一。`months` 为不重复的 1 至 12 月份整数，至少选一个。方案至少包含一个执行项。项 ID 在方案内唯一，使用 1 至 64 个英文字母、数字、下划线或短横线，首位为字母或数字。文本项使用 `text`，整数项上下限为非负安全整数，单选项至少有一个非空选项，去首尾空白后不得重复。方案名称、任务标题、任务类别、执行周期、执行项名称与修改原因必填。

新建、修改及新建并送审时，方案名称 `name`、任务类别 `category` 和执行周期 `cycle` 每项原文最多 1000 个 Unicode 码点，去除首尾空白后最多 224 个码点。中间空格计入长度，超限返回 400 并指出字段，不截断。任务标题、执行项名称、选项和修改原因仍各限 1000 字。

可选的 `description` 为不超过 300 字的普通文本，保存时去除首尾空白。新建时省略为空，修订时省略保留原说明，传 `""` 可清空。传 null 或非文本会返回 400。总览、保存响应和历史方案快照均提供该字段。旧版本没有说明时读作空字符串，无版本的列表和详情在说明为空时保留原字段集。

方案初始版本为 1。修改时将六个必填字段连同当前版本及原因发往 `PUT /plans/{id}`，例如在上述对象中改标题并附加 `"version":1`、`"reason":"调整汇总范围"`。每次修改追加版本，只改说明也会使原版 CSV 预检过期。预置方案及历史初始版本的角色和时间为 null。下达时保存方案名称、说明、版本、任务、类别、周期和执行项，旧工单不会随模板修改而变更。历史工单与预审未记录的 `planVersion` 或 `description` 不从当前方案补写。

计划日期使用 `YYYY-MM-DD`，结束日期不得早于开始日期。下达时校验计划开始月份。单笔下达省略两者时采用 2026 年 11 月整月。

每个执行项都有 `id, label, type`。提交时，`note` 是必填的结果说明，`itemResults` 按执行项 ID 填值。只能提交本工单定义的执行项，退回后须重新完整提交。说明和文本项不超过 1000 字，去除首尾空白后不能为空。

| 虚构方案 | 执行月份 | 填报规则 |
| --- | --- | --- |
| S1-PP1 月度生产资料计划 | 每月 | `summary` 为 `text`。单个文本项可省略整个 `itemResults`，此时用 `note` 填入 |
| S1-PP2 季度培训计划 | 2、5、8、11 月 | `attendees` 是 `integer`，取值在 `min` 和 `max` 之间，含边界。`record` 是 `choice`，从 `options` 中选一个值 |

## 可选试用 · 执行前预审

预审和结果复核分别记录。直接调用 `POST /tasks` 或 `POST /dispatch` 不需要先申请预审。选择预审时，申请通过前不会生成工单，也不计入任务列表和执行统计。

以下示例使用虚构的初始方案。先从根 GET 核对方案当前版本。首次调用 `POST /requests`，后续操作都调用 `POST /requests/{id}/actions`，其中 `id` 取首次响应中的申请编号。

| 操作 | 请求体 | 预期申请状态与版本 |
| --- | --- | --- |
| operator 提请 | `{"planId":"S1-PP1","planVersion":1,"startDate":"2026-11-10","endDate":"2026-11-15","note":"提请核对虚构计划","requestId":"fictional-approval-01"}` | pending，1 |
| reviewer 退回 | `{"action":"return","version":1,"note":"请调整计划日期"}` | returned，2 |
| operator 修改重提 | `{"action":"resubmit","version":2,"planId":"S1-PP1","planVersion":1,"startDate":"2026-11-16","endDate":"2026-11-20","note":"已调整资料汇总日期"}` | pending，3 |
| reviewer 通过 | `{"action":"approve","version":3,"note":"同意执行"}` | approved，4 |

申请列表按新建顺序倒排，空列表返回 `[]`。每条申请提供 `id, stationId, requestId, version, status, note, taskId, history` 和当前申请的计划快照。快照包含 `planId, planVersion, planName, title, category, cycle, items, startDate, endDate` 和当时的方案说明 `description`。顶层 `note` 是最近一次提请或重提说明。`history` 按版本递增，每条保存当时的计划快照和 `version, action, status, role, at, note, taskId`，动作依次可为 `submit`、`return`、`resubmit`、`approve`。

- 提请须带本站唯一的 `requestId`（非空且最多 128 字符）。同标识、同内容重试返回该申请当前状态，改内容复用标识返回 409。重提保留原申请编号，需提交完整计划字段，可选择本站其他方案。
- 每次操作均使用申请当前整数版本。说明或意见最多 1000 字，提请、重提和退回时必填，通过时可传空字符串。审核员可直接通过待预审的申请。方案改版后，旧版申请通过时返回 409，仍可退回并由操作员核对最新版本后重提。
- 通过前 `taskId` 为 null。通过和生成一张 `assigned` 工单在同一事务中完成，工单的 `approvalRequestId` 指向来源申请。用相同申请版本和意见重试通过，仍返回同一结果。之后用 `GET /tasks/{taskId}` 读取工单自己的版本并填报、复核。结果退回或归档不会改写预审历史。

### 批量预审

当总览返回 `batchApproval: true` 时，审核员可以在执行前预审中选择同站的待审申请。先按完整申请编号核对方案版本、执行期和项目部，再统一通过或退回。旧服务仍可逐笔办理。这里给出两份虚构申请的请求示例，实际使用时从申请列表取编号和当前版本。

```json
{
  "requestId": "example-approval-batch",
  "action": "approve",
  "note": "已核对虚构方案和日期",
  "items": [
    {"id": "approval-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "version": 1},
    {"id": "approval-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "version": 3}
  ]
}
```

- 请求标识为 1 至 128 位英文字母、数字、下划线或短横线。每次新办理使用独立标识。每项只传申请编号和版本，列表至少一项，不能重复。意见最多 1000 字，`approve` 可留空，`return` 必须写明原因。
- 每份通过的申请各自生成一张待执行工单。退回不产生工单。任一项已办理、版本不符或通过时方案有变，整批不保存。错误中的序号从 1 开始。预审、生成工单、操作记录和整批回执一起提交。变更过方案的申请可以退回给运行员重提。
- 成功返回 `{stationId, requestId, action, note, requests}`。意见去掉首尾空白，`requests` 保持输入顺序，包含办理时的完整申请和逐笔历史。每份申请的末条历史记录本轮意见。后续重提不会改变原回执。最新状态请查申请列表，通过后按 `taskId` 查看工单。
- 连接中断时先按原标识查询回执。未查到只表示当前没有可核对的结果。相同请求按原标识重放只返回原回执，改变顺序、内容或动作后复用标识返回 409。初始化时按需创建 `production_approval_batches` 表，不补造历史。

### 新建方案并送审

没有可用方案时，先确认本站总览返回 `newPlanApproval: true`。由运行员手工填写方案、任务和计划期，向 `POST /requests/with-plan` 发送一次请求。以下为虚构跨年示例。

```json
{
  "requestId": "sample-year-end-01",
  "project": "示例一部（虚构）",
  "plan": {
    "name": "跨年资料核对（虚构）",
    "title": "整理虚构清单",
    "category": "资料整理",
    "cycle": "按年",
    "months": [12],
    "items": [{"id": "summary", "type": "text", "label": "核对结果"}]
  },
  "startDate": "2026-12-31",
  "endDate": "2027-01-02",
  "note": "请预审虚构跨年计划"
}
```

新建方案与 `POST /plans` 的字段相同，不能传已有方案编号或版本。计划起月须在执行月份中。服务同时保存可复用方案、首版快照、待预审申请及两条站内操作记录。任一步失败都不保留本次变更。退回后保留方案，预审通过才生成工单。旧版服务没有此能力标记，客户端应隐藏该入口。

响应中的 `plan` 始终是本次创建的第 1 版，`request` 是申请最新状态。申请的首条历史含 `createdPlan: true`。如果连接中断，用原内容和原请求号重试，依据首版快照核对，不会再建方案或重复记入操作。申请已重提或方案已改名时，将原提交与申请第一条历史对照。两种预审入口共用本站请求号，跨入口或变更内容后复用该号返回 409。

## 批量下达、调期与结果复核

1. 在全新虚构演示库中，向 `POST /dispatch` 发送下列请求。预览不会创建工单或登记请求号。预览行有临时 ID（如 `preview-1`）、`version: 0`、空历史和拟下达状态 `assigned`。确认时保留明细，把 `preview` 改为 `false`。每行都要有方案和起止日期。同一批不可重复提交相同方案及起止日期。单笔或批量明细建议传 `planVersion`，服务会拒绝过期模板。

```json
{
  "requestId": "fictional-batch-01",
  "preview": true,
  "items": [
    {"planId": "S1-PP1", "planVersion": 1, "startDate": "2026-11-10", "endDate": "2026-11-15"},
    {"planId": "S1-PP2", "planVersion": 1, "startDate": "2026-11-16", "endDate": "2026-11-25"}
  ]
}
```

2. 对第一张工单执行 `PUT /tasks/{id}`，传 `{"version":1,"startDate":"2026-11-20","endDate":"2026-12-02","reason":"虚构资料接收日期调整"}`。仅 `assigned` 可调整，允许跨月，起止日期应有变化。历史追加 `reschedule`，`before`、`after` 各存起止日期，`note` 保存原因。工单仍为 `assigned`，版本为 2。查询月份按调整后的开始日计算。
3. 按下节单笔动作提交两张工单。第一张用版本 2 提交文本，第二张用版本 1 提交人数和选项。审核员将示例 ID 换成实际 ID，向 `POST /review` 发送 `{"items":[{"id":"第一张ID","version":3},{"id":"第二张ID","version":2}],"action":"return","note":"请补充虚构资料"}`。仅 `submitted` 可审核，退回须填写意见。重新提交后，取每条的最新版本，再将动作改为 `archive` 可整批归档。

两类批量操作均要求非空明细。审核中任务 ID 不可重复，每项必须带当前整数版本。一项失败则整批回滚，错误会指出失败行号。

### 工单流转记录核对

可办理工单在站内总览、清单、详情、单笔下达、带 `requestId` 的站内批量下达确认及流转成功响应中提供 `taskRevision`。值为 64 位小写十六进制，按工单本身计算，覆盖项目部、派发时的方案、当前执行结果和全部历史（含历次意见及照片引用）。不包含界面提示或依据本身，不入库。已归档或资料残缺的工单可无此字段。预览、预审、无请求号的旧批量下达和跨站冻结回执维持原格式，办理前应读取站内最新详情。

拿到该字段后，原样随同一份工单的 `version` 传给 `PUT /tasks/{id}`、`POST /tasks/{id}/actions` 或 `POST /tasks/{id}/submissions`。批审 `POST /review` 将各自的 `taskRevision` 放入对应的 `items[]`，不可放在批次顶层。格式错误返回 400，内容变化返回 409。服务在同一事务中核对后再写入，批审全部通过核对才写第一张。冲突时保留草稿并刷新核对，不得删除字段重试。旧服务未提供该字段时仍可按原接口办理，缺少该字段的请求无法识别同编号、同版本但历史不同的副本。

调期、提交或重新提交、退回、归档和批量审核均先核对权限与请求版本，再核对工单自身的流转记录。若记录缺失或与当前工单不符，返回 HTTP 409 和“工单流转资料不完整或与当前版本不符，仅可查看，请核实”。批审会标出出错的项号，同批其他工单也不保存，不新增操作记录。

`production.valid_task_history(task)` 接收工单列表或详情返回的字典，返回布尔值，不修改工单。首条必须是运行员直接下达或审核员预审通过时生成的 `assign`。每个工单版本对应一条记录，动作、角色和时间须完整，按顺序执行这些动作应得到当前状态。首次提交前可以多次调期，各次调期的原日期和新日期应前后衔接，最后一次应与工单日期一致。

旧单可缺少 `planVersion`、`description`、`project` 或 `approvalRequestId`。这些字段不参与流转核对。列表与详情保留可读取的原历史，无法解析的历史在响应中显示为 `null`。服务不会根据模板、当前状态或派单回执补造历史。

单笔和批量下达均可在请求顶层传入 `requestId`，为 1 至 128 字符的非空字符串。每次新下达生成新标识，网络重试沿用原标识和内容。同站同标识同内容重试返回首次成功响应，工单后来发生的调期、审核等变动请通过详情查询。更换接口、调整明细内容或顺序后复用同一标识会产生冲突。失败和预览不占用标识。兼容未提供标识的旧客户端，每次成功请求均会创建新工单。

## 工单执行项与填报结果核对

`production.valid_task_items(task) -> bool` 可供在线办理和离线核对共用。传入已解码的工单字典，至少含 `items`、`history`、`itemResults` 和 `result`。前三项在数据库里为 JSON，读取后先解析为列表、列表、字典。函数只核对工单自身，不读库，不修改输入。离线检查还需分别调用 `valid_task_history(task)` 和 `photos.require_available(db, task)` 核对流转及原图。

- 使用工单冻结的执行项，按保存方案时的规则核对编号唯一、名称、类型、范围与选项。方案改版不改变已派工单。仅凭工单内部的一致性无法证明原资料从未被同步改写。
- 只有 `submit` 记录可带 `itemResults`。每轮都要有完整的说明及逐项答案。文本非空，整数不接受布尔值和浮点数，单选值须属于该项原选项。旧版单文本请求可省略答案，服务在保存时已将说明填入答案。读取历史时不会用说明补造丢失的答案。
- 尚未提交时，`result` 为空字符串且 `itemResults` 为空对象。已提交、退回和归档时，当前说明及答案必须与最后一次提交的 `note` 和 `itemResults` 一致。审核意见单独保留。
- 流转完整而执行项或结果异常时，总览、列表和详情仅给该工单增加 `itemsIncomplete: true`。无法解析的字段在响应中为 `null`，库内原值保留。调期、提交、重提、退回及归档均拒绝办理并返回 409。批审指出错误项号并整批回滚，其他工单仍可单独办理。附图异常沿用 `photosUnavailable`，执行统计继续按实际流转事件计算。

## 生产任务附图

仅使用程序生成的虚构样例图。首次填报或退回补报时，可将 1 至 3 张图片和填报内容一起提交至 `/tasks/{id}/submissions`。版本、填报项和说明沿用原规则。每次提交返回新的工单版本。收到版本冲突或回执丢失时先重新读取工单，核实本轮历史及原件后再决定是否重填。

- 新图传 `{name,dataUrl}`。名称去首尾空白后为 1 至 100 字，不含路径。使用 `data:image/png;base64,` 或 `data:image/jpeg;base64,` 加标准 Base64 数据。每张原件最多 512 KiB，完整请求最多 4 MiB。复用巡检图像格式校验，按原字节保存，同名图片各有独立编号。
- 退回后可用 `{id}` 保留本单**最近一次提交**中的图片，可与新图混排。同一编号只可引用一次。省略某图仅表示这次不再附它。无图重提应使用原 `/actions` 且不传 `photos`，该入口仍限 64 KiB。此后不能再引用之前的图片，早期原件仍能按原提交记录查看。
- 带图的 `submit` 在 `history` 中以 `photos` 数组按输入顺序保存 `{id,name,mime,size,sha256}`。其中 `id` 是 32 位小写十六进制编号，`size` 为原件字节数，`sha256` 为 64 位小写十六进制摘要。取图响应的 `Content-Digest` 使用相同 SHA-256 的 Base64 表示。无图事件不增加该数组，不从其他轮次补图。
- 总览、列表及详情会对照各次提交、附图顺序、原件元数据和实际字节摘要。详情、下载和流转还要核对图片格式。缺件或不符时，仅相关任务带 `photosUnavailable: true`，格式损坏的整组引用从响应中省略，库内原文保留。该任务仅供查看，读图及变更返回 409。批审标明问题项并整批回滚，可另选健康单办理。流转统计仍按已发生的任务事件计算。
- 新上传的图片始终完整解码。服务进程只记住最近通过格式校验的 256 组 MIME 类型和 SHA-256 摘要。每次回读仍按当前权限、站点和工单核对原记录、文件名、大小和引用顺序，从库中读取原件并重算摘要。只有类型和实际字节摘要都匹配时，才复用格式校验结论。并发首次回读可共用同一次成功解析。失败不记入，服务重启或记录淘汰后按需重新解析。缓存不含图片、文件名、工单、身份或授权信息。
- `production_photos` 保存原件，`production_photo_refs` 按站点、工单、提交版本和序号追加引用。两表由模块初始化，不改旧工单。新图、每轮引用、填报结果和提交活动共用一次业务事务。备份和恢复需保留同一时点的完整业务库。旧服务缺少核图能力，带图单应使用支持该接口的服务复核。

## 生产任务 CSV 导入

**直接下达，不走可选执行前预审。** 需要预审的任务请通过方案的提请审核入口办理。以下格式仅用于本机虚构演示。

1. 下载 `GET /dispatch/import`。样表按本站当前方案编号、版本和可执行月份生成，最多列举两条。无可下达方案时返回 404 并提示先维护方案。虚构新库的样表示例如下。

```csv
电站编号,生产方案编号,方案版本,计划开始日期,计划结束日期
S1,S1-PP1,1,2026-11-01,2026-11-30
S1,S1-PP2,1,2026-11-01,2026-11-30
```

2. 使用 UTF-8 CSV，可带 BOM。含表头和 BOM 共不超过 16 KiB。保留表头和列顺序，填写 1 至 20 条，单元格内不要换行。用本站当前生产方案及正整数版本。日期用 YYYY-MM-DD，开始日须在执行月份内，结束日不早于开始日。同批相同方案、开始日和结束日的所有重复行都会标错。
3. 向 `POST /dispatch/import` 提交 `{csv, preview:true}`，其中 csv 为完整文件文本。响应含 `stationId, total, valid, invalid, duplicates, rows, previewId`。每行含 `line, stationId, planId, planName, title, planVersion, currentVersion, startDate, endDate, errors`。首条数据行号为 2。无匹配时当前版本为 null。文件结构、编码或大小错误返回 400。逐行问题在 200 响应的 errors 中列出，duplicates 统计所有涉及重复的行。有错时 previewId 为 null，修正后重新预检。预检不写库，也不返回工单。
4. 无错时向同一路径提交 `{csv, preview:false, previewId, requestId}`。原样保留文件文本和预检编号，每次新确认生成 1 至 128 字符的非空请求标识。电站、文件或方案版本变化时返回 409，整批不落单。成功返回 `{tasks:[...]}`，按文件顺序生成 assigned 工单。若未收到响应，原请求重试返回首次结果，后续调期或方案改版也不会重复下达。

预检编号由站点和原文件内容计算，换行或 BOM 变化也应重新预检。确认在业务事务中重新校验全部方案，沿用批量派单的快照、工单和防重记录，仅保存文件摘要和首次响应，不保存原 CSV。

## 生产方案清单导出

读取本站生产概览后，将 `plansSnapshot` 作为 `snapshot` 连同当前 `q`、`category` 条件传给下载接口。服务在同一个读事务内先核对本站全部方案的编号、版本及完整内容，再从这份目录筛选导出。可以在未变化的目录上切换筛选条件。即使修订的是筛选外的方案，或内容已改回原值，原快照也会失效。任务派发、调期、预审和结果审核不改变方案目录版本。

`snapshot` 必须是单个 64 位小写十六进制字符串。格式错误或重复传值返回 400。站点或目录版本不符返回 409，请刷新本站方案、核对筛选结果后重新选择下载。省略该参数仍按原行为导出查询时的清单。若旧服务未返回 `plansSnapshot`，仍可查询方案和操作工单，但无法核对下载版本。

有本站方案查询权限的角色可用 `GET /plans/export?q=培训&category=培训` 下载 UTF-8 带 BOM 的 CSV。未选的条件省略。依次导出电站编号、生产方案编号、方案名称、任务标题、类别、执行周期、执行月份、方案版本、执行项数和方案说明。旧版前九列顺序不变，第十列无说明时留空。无匹配时仅有表头。文本以表格公式符号开头时会加单引号。方案清单仅用于查阅，导入工单仍使用五列直接下达样表。

## 虚构验收示例

1. 用 operator 读取 `GET /plans/S1-PP2`，然后向 `POST /tasks` 发送 `{"planId":"S1-PP2","startDate":"2026-11-15","endDate":"2026-11-26"}`。预期收到如下结构，工单 ID 和时间由服务生成。

```json
{
  "id": "prod-00000000000000000000000000000001",
  "stationId": "S1",
  "planId": "S1-PP2",
  "planVersion": 1,
  "planName": "季度培训计划（虚构）",
  "project": "示例一部（虚构）",
  "description": "",
  "title": "整理班组培训记录",
  "category": "培训",
  "cycle": "季度",
  "items": [
    {"id": "attendees", "label": "实到人数", "type": "integer", "min": 0, "max": 10000},
    {"id": "record", "label": "培训记录", "type": "choice", "options": ["已整理", "待补齐"]}
  ],
  "startDate": "2026-11-15",
  "endDate": "2026-11-26",
  "status": "assigned",
  "result": "",
  "itemResults": {},
  "version": 1,
  "history": [
    {"action": "assign", "role": "operator", "at": "2026-11-15T09:00:00+08:00", "note": "季度培训计划（虚构）", "planVersion": 1, "description": "", "project": "示例一部（虚构）"}
  ]
}
```

2. 使用返回的工单 ID，依次调用 `POST /tasks/{id}/actions`。每次都传上一响应中的整数 `version`。退回必须说明原因，归档可省略意见，审核时不能改填报项。

| 角色 | 请求体 | 预期状态和版本 |
| --- | --- | --- |
| operator | `{"action":"submit","version":1,"note":"初报","itemResults":{"attendees":6,"record":"待补齐"}}` | submitted，2 |
| reviewer | `{"action":"return","version":2,"note":"请补齐记录"}` | returned，3 |
| operator | `{"action":"submit","version":3,"note":"已补齐","itemResults":{"attendees":7,"record":"已整理"}}` | submitted，4 |
| reviewer | `{"action":"archive","version":4}` | archived，5 |

3. 用 manager 查询 `GET /tasks?planId=S1-PP2&status=archived` 并打开详情。`result` 为“已补齐”，`itemResults.attendees` 为 7。`history` 按操作顺序包含五条记录，每条保存动作、角色、东八区时间和说明，两条提交记录各自保留当次 `itemResults`。归档后再次变更应返回 409。
4. 切换至 S2 用 manager 查询同一工单 ID，预期 404。切回 S1 查询站点巡检列表，确认其中没有该生产工单。

## 独立测试

统一服务负责调用 `initialize(db)`，校验站点权限并在写入前开启事务。保留原 `production_plans` 和 `production_tasks` 表结构。`production_plan_revisions` 保存方案快照，`production_dispatch_requests` 保存站内下达请求与首次响应。`production_approval_requests` 单独保存执行前预审申请及历史。

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。
