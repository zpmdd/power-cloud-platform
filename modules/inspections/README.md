# 电力云平台 · 巡检统计与追溯

以下站点、方案、角色和任务均为虚构样例。巡检统计只读站点现有的 `tasks` 和 `plans(sid, db)`。同一事务内读取本站内置和新增方案，初始化不建表、不生成任务。派单、填报、退回和归档仍使用[站点任务接口](../../services/api/README.md)。

## 查询

统一前缀为 `/api/stations/{sid}/inspections`。演示模式通过 `X-Demo-Role` 选择角色，`operator` 和 `reviewer` 可查 S1，`manager` 可查 S1 和 S2。本机登录模式沿用统一身份接口，站点范围取角色与本人授权的交集。以下接口均为只读。

| GET 示例 | 响应 |
| --- | --- |
| `/api/stations/S1/inspections?planId=S1-P1&month=2026-11` | `{stationId, workPlans, summary, items}`。任务按创建顺序倒序排列，与站点任务列表一致 |
| `/api/stations/S1/inspections/report?year=2026` | `{stationId, workPlans, summary, byPlan, byMonth}`。两组分别按方案、派单月汇总 |
| `/api/stations/S1/inspections/{id}/history` | 单条任务的完整字段和 `history` 数组，使用列表中的任务 `id`，不接受筛选参数 |

列表与报表接受相同的可选参数。省略筛选时读取该站全部任务，新派任务随即可见。每个参数只能提供一个非空值，多个条件取交集。

| 参数 | 规则 |
| --- | --- |
| `planId` | 使用 `GET /api/stations/{sid}/plans` 的 `id` 或本站任务中实际保存的历史方案编号。停用不影响已派任务的统计 |
| `status` | 当前状态为 `assigned` 已派单、`submitted` 待审核、`returned` 已退回或 `archived` 已归档 |
| `year`、`month`、`startDate` 与 `endDate` | **派单日期**按东八区计算，年度、月份、日期范围三选一。示例为 `year=2026`、`month=2026-11` 或 `startDate=2026-11-01&endDate=2026-11-30` |
| `plannedYear` | **计划开始年度**，四位数字。跨年任务只归入计划开始日所在年度，可与派单年度或计划查询日期组合 |
| `plannedStartDate` 与 `plannedEndDate` | **计划查询范围**的下限与上限。任务计划期与查询范围有任意一天重叠即命中，每张单只计一次 |
| `workPlan` | 精确匹配任务派单时的工作计划全名，区分大小写，单行最多 80 字。名称中的加号、空格和 & 等字符应按 URL 查询参数编码 |

日期范围均按 `YYYY-MM-DD` 填写，含起止两日，可只指定一端。仅设查询下限时，计划结束日须在下限当日或之后。仅设上限时，计划开始日须在上限当日或之前。派单日期、计划开始年度和计划日期范围同时输入时取交集。以下查询匹配 11 月派单、计划期与 12 月相交的虚构任务。

```http
GET /api/stations/S1/inspections?month=2026-11&plannedStartDate=2026-12-01&plannedEndDate=2026-12-31
GET /api/stations/S1/inspections/report?month=2026-11&plannedStartDate=2026-12-01&plannedEndDate=2026-12-31
```

列表与报表在同一数据状态下应返回相同的 `summary`。上述任务仍计入 11 月的派单统计，即使在 12 月重提、归档，查询时也显示最新状态及全部退回次数。工作计划条件独立生效，旧单缺少某个字段时只影响该字段的筛选。缺失值显示「未记录」，不根据派单日或当前方案推算。

例如一张 2026 年 11 月派发、计划从 2026-12-30 至 2027-01-03 的虚构工单，以下两个查询均命中一次。改用 `plannedYear=2027` 则不命中。计划期仅描述这张工单的计划起止时间，不会自动排期或逐日拆单。

```http
GET /api/stations/S1/inspections?plannedStartDate=2027-01-01&plannedEndDate=2027-01-01
GET /api/stations/S1/inspections/report?year=2026&plannedYear=2026&plannedStartDate=2027-01-03
```

## 响应字段

下面是虚构任务两次退回、三次提交后归档的列表示例。

```json
{
  "stationId": "S1",
  "workPlans": [],
  "summary": {
    "total": 1,
    "byStatus": {"assigned": 0, "submitted": 0, "returned": 0, "archived": 1},
    "executedCount": 1,
    "returnedTaskCount": 1,
    "returnCount": 2,
    "executionRate": 100.0,
    "archiveRate": 100.0
  },
  "items": [{
    "id": "ab12ab12ab12ab12ab12ab12ab12ab12",
    "stationId": "S1",
    "planId": "S1-P1",
    "title": "逆变器日常巡检",
    "status": "archived",
    "result": "虚构复检，已补充读数",
    "version": 7,
    "assignedAt": "2026-11-30T23:59:59+08:00",
    "updatedAt": "2026-12-01T00:01:00+08:00",
    "submitCount": 3,
    "returnCount": 2
  }]
}
```

- `workPlans` 为本站已派任务中保存过的非空工作计划名称，按全名去重并排序。列表与报表提供相同的候选项，筛选后仍可选择历史名称。它不参与任务计数。
- 本站任务引用了当前目录缺失的方案时，列表与报表另返回 `historicalPlanIds`，列出本站所有此类历史编号。报表按原编号分别汇总，名称中标明「目录缺失」。这些编号仅供查询，不会写入方案目录或获得派单资格。无关联历史任务且不在本站目录的方案编号仍返回 400。
- `items` 保留任务当前字段，`result` 为最近一次填报结果。另附派单时间、最后动作时间、提交次数和退回次数。历史接口在这些字段上增加 `history: [{action, role, at, note, answers?, photos?}]`。按原始动作顺序展示，包括同秒操作。每次重新提交都保留先前的结果和审核意见。
- 新版逐项任务在根字段保存 `workPlan`（工作计划）和 `cycle`（执行周期），与计划起止日期一同取派单时的值。修改工作计划、调整周期或启停方案不改变已派任务。
- `plannedDate` 为计划开始日，`plannedEndDate` 为可选的计划结束日。仅跨日任务保存结束日。有开始日而缺少结束日的历史任务按单日查询和展示。旧文字单没有计划日期，参与原派单统计，指定计划年度或计划日期范围后不匹配。
- 逐项任务的 `planVersion` 为派单时的方案版本，`version` 为任务自身版本。`inspectionItems` 保存派单时的项目、对象、标准版本、标准和方法。顶层 `answers` 是最近一次提交结果，回看某次提交时只用该条历史的 `answers`，按 `itemId` 对应项目 `id`。多选值为字符串数组，其余为字符串。旧文字任务不补写日期、版本或答案。
- `summary.total` 为筛选后的任务数。四个 `byStatus` 数值之和等于 `total`。`byStatus.returned` 仅统计当前待补充的任务，`returnedTaskCount` 统计曾被退回的任务，`returnCount` 累加每一次退回。
- `executedCount` 统计至少提交过一次的任务，重复提交只计一项。`executionRate` 和 `archiveRate` 分别用已执行数和已归档数除以 `total`，按 0 到 100 的百分数返回，使用十进制四舍五入到两位小数。32 项中归档 1 项时归档率为 3.13%。无任务时计数为 0，两项比例为 `null`。
- 报表的 `byPlan` 每行含 `planId`、`planName` 和全部汇总字段，保留筛选范围内没有任务的在册方案。缺少目录表或条目时，按本次命中或明确选中的历史编号单列。各方案任务数之和应等于 `summary.total`，后台收到不一致的报表时提示核对。`byMonth` 每行含 `month` 和全部汇总字段，仅列有匹配任务的月份，按月份升序。两组的汇总字段都直接放在行内。

失败响应为 `{"error":"说明"}`。参数无效或方案不属于所选站点返回 400。无站点权限或向本模块提交写操作返回 403。任务不存在、任务属于其他站点或路径无效返回 404。

## 流转记录不完整时

任务明细、方案报表、单条历史、逐月统计和 CSV 导出在计数前核对工单版本、流转顺序与当前状态。所需流转资料缺失或相互矛盾时返回 409，说明巡检或生产工单需要核实，不生成部分统计或文件。原始工单和历史保持不变。旧单缺少后续版本才提供的工作计划、方案版本、项目部或照片等可选信息，不影响流转完整性。

- 巡检先按本站、方案、当前状态、工作计划和计划日期筛选。仅首条有效派单记录能确定派单日，缺少派单日时无法依时间排除该单，相关查询也会返回 409。后续流转不全但派单日明确时，其他派单时段仍可查。可以通过站点任务列表查找标记了 `historyIncomplete` 的工单。
- 生产按当前计划开始月确定统计范围，并使用生产工单的流转规则核对预审下达、调期、提交和审核。查询其他站点或单独选择未受影响的任务类型时，原统计及导出仍可用。

## 生产与巡检逐月统计

在后台「巡检统计与追溯」的「任务执行统计」中查询。该页签独立选择任务类型和月份区间，沿用当前站点与权限。任务明细和执行报表中的计划日期、工作计划等条件只作用于这两个视图，逐月统计与导出仍使用下面的独立参数。

```http
GET /api/stations/S1/inspections/execution?year=2026&startMonth=10&endMonth=12&taskType=all
GET /api/stations/S1/inspections/execution/export?year=2026&startMonth=10&endMonth=12&taskType=all
```

四位年度 `year` 默认 2026，`startMonth` 和 `endMonth` 默认 1 和 12，含首尾且不可倒序。`taskType` 接受 `production`、`inspection` 或默认的 `all`。每个参数仅允许一个值。

返回 `{stationId, year, startMonth, endMonth, taskType, snapshot, groups}`。每个分组含 `taskType, dateField, summary, byMonth`。组内合计和逐月行复用巡检汇总字段，另含 `inProgressCount`。每个月都有一行，含 `month`，空月的比例为 `null`。区间比例按总任务数加权计算。

| 分组 | 日期依据 | 数据来源 |
| --- | --- | --- |
| `production` 生产 | `startDate` 计划开始月，调期后按最新计划开始日 | 同站 `GET /production/tasks?year=2026` |
| `inspection` 巡检 | `assignedAt` 东八区派单月，计划日期不参与归属 | 同站巡检任务的首次派单记录 |

本地演示按查询时的最新状态统计。总任务等于执行中（`assigned + returned`）、未审核（`submitted`）、已归档（`archived`）三者之和。完成数取已归档数。已执行数另计，包含被退回过且当前仍待补充的任务。跨月提交和归档仍计入原业务月份。原查询仅涵盖所选站点，不按当前组织过滤历史任务。

导出使用同一查询和计算逻辑，返回 UTF-8 带 BOM 的 CSV。每组含逐月明细和区间合计，百分数显示两位小数，分母为零时留空。后台导出会额外传入查询返回的 `snapshot`。服务重读数据后如发现结果变化，返回 409，重新查询后即可导出。直接请求导出时可省略该参数以获取最新结果。

### 按生产部和项目部统计

工作台「任务执行情况统计」默认选中当前电站、生产任务和当前统计年度。可另选生产部、项目部、业主、电站、任务类型和同年起止月。选择上级条件时，下级条件回到范围内全部，点击「统计」后应用。电站来自当前授权清单，不改变工作台站点。

组织横表在原单站查询上增加 `organization=1`。每个站点仍单独鉴权，服务返回的 `organization` 包含当前站档的 `productionDepartment`、`projectId`、`project`、`owner` 和本期未归入项目的生产任务数 `excludedProductionCount`。生产部无值时显示「未登记」。生产任务只统计派发时项目部与当前站档相符的工单。巡检按当前电站项目部归集，不推定历史组织变动。

按生产部、项目编号和名称以及任务类型分组。选全部任务时分行展示生产和巡检。每月依次列出总任务、已完成、未审核、执行中。已完成取审核归档数，已执行仍单列在各站明细中。整月无任务时保留组织行，四格留空。有任务时各状态实报零显示 0。

所有选中站点的组织、月份和任务状态核对一致后才汇总。下载前逐站带 `organization=1` 和各自的 `snapshot` 重读原查询。任一站读取失败或快照改变时不下载。各站快照独立，跨站查询没有共用一个数据库时点。横表 CSV 和页面共用分组与月份格，保留两层表头。原单站逐月 CSV 的路径、默认参数和格式保持不变。

## 验收

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

服务挂载此模块后，在空的虚构演示库中按以下步骤核对。

1. 用 `operator` 向 `POST /api/stations/S1/tasks` 发送 `{"planId":"S1-P1"}`，记下返回的 `id` 和 `version`。查询 `GET /api/stations/S1/inspections?status=assigned`，应看到新任务。
2. 向 `POST /api/stations/S1/tasks/{id}/actions` 依次发送 `submit → return → submit → return → submit → archive`。提交使用 `operator`，审核使用 `reviewer`。每步带上一步返回的版本，例如第一步发送 `{"action":"submit","version":1,"note":"虚构巡检结果"}`。
3. 用实际派单月份查询列表与报表，核对汇总相同，方案 S1-P1 已归档 1 项、退回共 2 次。历史应有 7 条动作，包含派单和两次审核退回的说明。
4. 以 `manager` 在 S2 查询同一任务的历史，应返回 404。以 `operator` 查询 S2 报表，应返回 403。
5. 另建一张 11 月开始、12 月截止的虚构生产单，提交后查看同年 11 至 12 月统计。确认仅生产组 11 月计入该单，未审核增加 1，归档数不变。导出并核对两组的明细和合计。
6. 通过新版巡检方案派发任务，逐项提交、退回、修改一项再提交、归档。在历史回溯中展开两次填报，核对各轮答案、计划日期和方案版本。
7. 修改方案的工作计划和执行周期，按新版另派一单。分别用两个完整名称查询，核对新旧任务的周期及名单。再将派单月份与跨月的计划日组合查询，确认旧文字单只在未限制计划日期和工作计划时出现。清除筛选可恢复本站全部任务。
8. 派发一张 12 月底至次年 1 月初的虚构工单。分别查询首日、期间某日、末日，均命中同一张单。按计划开始年度查询只归入前一年，明细与历史显示同一组起止日期，按月统计仍归入原派单月。
