# 电力云平台电量报表

电量按站点和东八区自然月汇总，接口使用 kWh 数字。上下网实绩与上网偏差可精确到 0.1 kWh，换算为万 kWh 时可有五位小数。整度结果、各项计划和其他电量保留整数 kWh。每次查询读取当前值，修订后重新查询即可。本文数据全部为虚构样例。

报表只读。演示模式通过 `X-Demo-Role` 选择角色，`operator`、`reviewer` 可读 S1，`manager` 可读 S1、S2。本机账号模式沿用登录会话，角色范围与账号授权站点取交集。查询和下载遵循同一站点权限。

## 发电月报和年报

发电计划和实绩直接读取 `plans` 和 `daily`。以下两个接口返回 JSON。

| 请求示例 | 参数 | 响应 |
|---|---|---|
| `GET /api/stations/S1/reports?month=2026-11` | `month` 为 YYYY-MM，默认 2026-11 | `stationId`、`month` 和当月指标 |
| `GET /api/stations/S1/reports/annual?year=2026` | `year` 为 YYYY，默认 2026 | `stationId`、`year`、`months`、`total` |

年份范围 1000 至 9999。日期字段均为字符串。每个接口只接受表中对应的单个参数。空值、格式错误、重复或无关参数返回 400，越权返回 403，未知路径返回 404，报表拒绝 POST 和 PUT，返回 405。错误响应示例为 `{"error":"报表仅支持查询"}`。

月报示例

```json
{
  "stationId": "S1",
  "month": "2026-11",
  "planKwh": 5616000,
  "actualKwh": 5459280,
  "dayCount": 30,
  "hasPlan": true,
  "hasData": true,
  "deviationKwh": -156720,
  "completionRate": 97.21
}
```

年报的 `months` 固定按 1 至 12 月排列。每行包含 `month`、当月指标和从 1 月至该月的 `cumulative` 指标。顶层 `total` 等于 12 月的 `cumulative`。以下为 2026 年 S1 的 `months[10]`。

```json
{
  "month": "2026-11",
  "planKwh": 5616000, "actualKwh": 5459280, "dayCount": 30,
  "hasPlan": true, "hasData": true,
  "deviationKwh": -156720, "completionRate": 97.21,
  "cumulative": {
    "planKwh": 11419200, "actualKwh": 11165136, "dayCount": 61,
    "hasPlan": true, "hasData": true,
    "deviationKwh": -254064, "completionRate": 97.78
  }
}
```

### 发电指标和空值

| 字段 | 计算和展示 |
|---|---|
| `planKwh`、`hasPlan` | 期间内已有月计划之和。无计划时返回 0 和 false，已下达零计划时为 0 和 true。 |
| `actualKwh`、`hasData`、`dayCount` | 日报当前值之和、是否有日报、已报天数。无日报时返回 0、false、0。实报为零仍计入天数。部分填报按已报值合计。 |
| `deviationKwh` | 实际合计减计划合计，负数表示低于计划。整段无数据或任何月份仅有计划或仅有日报时为 null。 |
| `completionRate` | 仅统计同月计划大于零且有日报的月份。将这些月份的实际合计除以对应计划合计，再乘 100，四舍五入至两位小数。没有可比月份时为 null。 |

当月、年初至当月累计和全年使用相同的完成率规则。正计划月份实报为零时，计划仍计入分母。零计划、缺计划或缺日报的月份不参与完成率计算。计划、实绩和已报天数始终各自合计。计划和日报都没有的月份不影响其他月份的偏差。

例如，1 月仅有实报 12 kWh，2 月计划 40 kWh、实报 8 kWh。到 2 月累计计划 40 kWh、实报 20 kWh。因 1 月缺计划，累计偏差为 null。累计完成率仅用 2 月的 8 ÷ 40 计算，结果为 20%。

## 上网与下网电量对比

两个接口共用筛选条件。将起止月设为同一个月即可查月报。

| 请求示例 | 内容 |
|---|---|
| `GET /api/stations/S1/reports/grid?year=2026&startMonth=11&endMonth=11` | 11 月的上网计划、上网实绩和下网电量 |
| `GET /api/stations/S1/reports/grid?year=2026&startMonth=1&endMonth=12&status=behind` | 年内未完成上网计划的各月小计和筛选合计 |
| `GET /api/stations/S1/reports/grid/export?year=2026&startMonth=1&endMonth=12&status=behind` | 下载同一范围的 CSV |

`year` 默认 2026。`startMonth`、`endMonth` 默认 1 和 12，取值 1 至 12，可补前导零，包含首尾月份。起始月晚于结束月、空值、非法值、重复或多余参数均返回 400。未登录或会话失效返回 401，越站返回 403。

`status` 仅按当月上网计划与已报上网实绩筛选。

| 值 | 判定 |
|---|---|
| `all`（默认） | 保留范围内所有自然月 |
| `unknown` | 缺上网计划、计划为零或缺上网读数 |
| `behind` | 有正计划且有读数，上网实绩低于计划 |
| `reached` | 有正计划且有读数，上网实绩达到或超过计划 |

判断直接比较实绩与计划。例如离计划还差 0.1 kWh 时，即使完成率已舍入为 100.00%，仍归入 `behind`。部分填报按已报值计算，可比较 `dayCount` 与 `calendarDays` 判断覆盖天数。

JSON 在[计量年报](../metering/README.md)的 `stationId, year, months, total` 之外，顶层增加 `snapshot`。`months` 按自然月升序，每行包含 `month, calendarDays, exportPlanVersion, metrics, analysis`。`total` 仅汇总筛选所得月份，包含 `calendarDays, metrics, analysis`。其中 `metrics.export` 为独立上网计划和实绩，`metrics.import` 为下网读数，`metrics.generation` 为发电量，`metrics.auxiliary` 为综合厂用电量。各项独立取值，缺失为 null，实报零保留 0。

以下为虚构 S1 在 2026 年 11 月的 `months[0].metrics` 节选。

```json
{
  "export": {"planKwh": 5250000, "actualKwh": 4597225, "dayCount": 30, "deviationKwh": -652775, "completionRate": 87.57},
  "import": {"planKwh": null, "actualKwh": 14536, "dayCount": 30, "deviationKwh": null, "completionRate": null}
}
```

各电量独立合计，包含所选范围首尾月份的已报下网量。上下网实绩按十进制求和，先计算合计与偏差，再输出 JSON 数字。合计完成率仅使用有正计划且有实绩的月份，将这些月份的实际合计除以对应计划合计，再转为百分数，四舍五入到两位。没有可比月时返回 null。只要有月份仅有计划或仅有实绩，合计偏差就返回 null。

CSV 为带 BOM 的 UTF-8 附件，含站点、月份、计划上网电量、上网电量、下网电量、上网偏差、完成率、完成情况、两项已报天数和自然天数。各月小计后附合计，完成情况只标在月份行。上下网实绩和上网偏差保留有效十分位，整度不补小数，完成率保留两位，缺值留空。没有月份符合筛选时，CSV 仅有表头，JSON 的 `months` 为空数组，合计天数为 0，电量和完成率为 null。选中无读数的自然月时仍保留月份行。

### 按查询时的版本导出

1. 查询 `GET /api/stations/S1/reports/grid?year=2026&startMonth=11&endMonth=11&status=behind`，保留响应中的 `snapshot`。它是 64 位小写十六进制字符串，空结果也有快照。
2. 下载时使用同一站和筛选，向 `GET /api/stations/S1/reports/grid/export?year=2026&startMonth=11&endMonth=11&status=behind` 追加 `&snapshot=` 和刚才的值。格式无效、空值或重复传入返回 400。站点或条件不匹配、报表已变化返回 409，请重新读取并核对后导出。站点权限仍单独校验。
3. 快照覆盖站点、年份、起止月、完成情况及筛选前整个区间的计划、实绩、分析指标和版本。月份前导零、参数顺序和显式指定默认值不影响结果。即使修订的月份没入选，或两类计划和日报改回原数值，版本变化仍需刷新。其他站或区间外的修订不影响本次导出。

旧客户端省略 `snapshot` 时仍导出请求当时的数据。旧服务若未返回有效快照，客户端可查阅报表，需停用此项同版下载。原发电月报、发电年报和计量年报响应保持不变。

## 单月逐日核对

在上网月报中选中一个月，向 `GET /api/stations/S1/reports/grid/reconciliation` 传入原月报的 `year`、`startMonth`、`endMonth`、`status` 和 `snapshot`，每个参数必填一次。起止月应相同，且该月须符合筛选。参数错误或未选中该月返回 400。报表版本或筛选已变化时返回 409，请重新读取月报。

服务在同一读事务内核对月报并读取以下内容。

- `meter` 提供计量月报和逐日读数，`generation` 提供当月发电计划、版本和缺报日期。
- `firstPlans.generation` 和 `firstPlans.export` 分别是同站同月首版发电、上网计划，单位 kWh。首版为零时保留 0，未建计划或历史无法核实时为 null。两项独立核对，修订须连续且末版与本次查询的计划相符。历史发电计划允许从第二版的修订前值复原首版。首版数值参与核对快照，不返回修订原因或人员。旧服务可省略 `firstPlans`，此时不推断首版。
- `defects` 以东八区报缺日期筛选当月工单，仅带站点、工单号、版本、报缺时间、损失电量、总数和来源快照。初报已有电量时沿用该数。初报未知的工单可在[消缺时补报](../defects/README.md)，仅采用归档确认的末次补报值，待审和退回仍显示未填。次月已填量也按此核对。报缺日期不代表损失分摊日，故障损失与工单登记值不能直接相加。
- 当月有正损失工单时，`nextMonthLoss` 仅汇总同站下一个自然月的报缺登记，含 `stationId`、`month`、`total`、`known` 和 `reportedKwh`。零值计入已填，无已填值时合计为空。汇总与本月明细同次读取，纳入核对快照，不返回次月工单明细。旧服务可省略，没有适用工单或次月无法核实则为空。跨月试算不改登记日期和原报表。
- `stationId`、`month` 和 `gridSnapshot` 对应当前页面。顶层 `snapshot` 标识这次核对的来源组合，工单改变时也会变化。下载上网月报仍使用原月报的 `snapshot`。

`asOf` 是本次核对的东八区查询时间，精确到秒，不参与快照计算。其他人随后修订数据时，已返回的结果不会自动更新，可点“重新核对”读取最新结果。

## 同一时点的多站电量对照

`GET /api/reports/comparison` 在同一个读事务中取得所选站点的资料、月报、合计和版本。以下示例使用虚构站点。

| 用途 | 请求 |
|---|---|
| 按指定顺序对照两站全年数据 | `GET /api/reports/comparison?station=S2&station=S1&year=2026&startMonth=1&endMonth=12` |
| 核对单站一个月 | `GET /api/reports/comparison?station=S1&year=2026&startMonth=11&endMonth=11` |
| 虚构样例的生产电量统计 | `GET /api/reports/comparison?station=S1&year=2026&startMonth=1&endMonth=12&statistics=1` |

- 每个站点单独传一个 `station`，至少选一站。空值或重复站点返回 400。服务先核对整组站点，任一站点未知或不在角色和账号的授权交集内，整次返回 403，不提供部分结果。
- `year`、`startMonth`、`endMonth` 各必填一次。年份为 1000 至 9999，月份为 1 至 12，可补一位前导零。区间含首尾，起止相同即单月。倒序、格式错误、缺项及多余参数返回 400。对照接口保留所有月份，不接受 `status`，完成情况可在读取后按上网月报规则筛选。
- 顶层返回字符串 `year`、整数 `startMonth` 和 `endMonth`、按请求站序排列的 `stations` 数组及 `snapshot`。每站含 `stationId`、`name`、`capacityMW`、`owner` 和 `grid`。业主取自站点只读档案，修改展示别名不影响对照。每份 `grid` 与该站同区间的 `/reports/grid?…&status=all` 完全一致，含本站快照。月发电量取 `grid.months[].metrics.generation.actualKwh`，缺报为 null，实报零为 0。

导出前，在原请求后追加 `&snapshot={顶层快照}` 重新查询。复核成功仍返回完整 JSON，核对站序、筛选和权限后可用原结果生成 CSV。空值、重复或非 64 位小写十六进制返回 400。调换站序、更换区间，或所选站点的站名、容量、业主、月报及来源版本有变化时，返回 409，请刷新核对。单站的 `grid.snapshot` 只适用于该站对应的上网报表，不能用于多站复核。其他站及区间外的数据变更不影响本次对照。

### 生产电量统计口径

可选参数 `statistics=1` 为每站增加 `statistics`，并纳入整份报表的版本。原多站对照省略该参数时维持原结构。省份与项目部取站点档案，`projectId` 是分组依据。核定容量和并网容量取两座预置站的独立虚构示值，其余未维护时留空。月度 `zeroDays` 只数当天发电量明确填零的日期。月度 `external` 从独立日报当前版本的 `details.externalLossKwh` 汇总外部原因或检修损失电量和实报天数。零值计入已报，无记录时返回 `kwh=null`、`days=0`。仅在全部站日的上网量和对应损失均已填报时试算损失加回比例。

- 月度按业主小计。月完成率取当月上网量与计划比值，当年完成率用截至所选月的上网量除以全年计划。计划缺月或所选期间有整月缺报时，当年完成率留空。时间进度以东八区截至今天或所选月末较早者为准，站行落后至少十个百分点时提示。该阈值与取日方法用于演示。
- 年度按站列出所选月份。小计和总计的容量每站只计一次，等效利用小时数按上网电量除以并网容量试算。区间完成率仅合并同站同月上网计划为正且已报实绩的记录。
- 月度分析按项目部展示。限电率试用限电量除以上网量与限电量之和。限电、故障及外因损失分别加回上网量后与上网计划比较，三者不相互叠加。各项试算要求对应的日报与上网量覆盖全月，零分母留空。以上试算不回写实绩。

## 验收

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

在已注册 `reports` 的全新虚构演示库中可按以下步骤核对。

1. 查询 S1 月报和同月 `GET /api/stations/S1/energy?month=2026-11`。核对计划和 30 条日报之和。年报应有 92 条日报，全年计划 17222400，实际 16917168，完成率 98.23%。
2. 以 `operator` 调用 `PUT /api/stations/S1/energy/2026-11-01`，发送 `{"version":1,"kwh":401904,"reason":"虚构复核"}`。再次查询，11 月实际应为 5616000，完成率 100%。11 月和 12 月的累计实际均增加 156720，10 月和 S2 保持不变。重复提交相同版本应返回 409。
3. 查询 2027 年 1 月和全年，确认缺报标记、空偏差和空完成率。以 `operator` 查询 S2 年报应返回 403，以 `manager` 查询可读。
4. 查询上述 11 月上网与下网对比，核对独立上网计划 5250000、上网实绩 4597225 和下网电量 14536。查询 2026 全年 `behind`，应仅包含 10 至 12 月。CSV 合计上网计划 16060451、上网实绩 14705179、下网电量 40046，完成率 91.56%。
5. 在独立样例库以 `operator` 向 `PUT /api/stations/S1/metering/plans/2026-11` 提交 `{"kwh":4597225,"version":1,"reason":"虚构复核"}`。11 月应移到 `reached`，重新导出应与筛选一致。重复提交该版本应返回 409。发电报表保持原值。
