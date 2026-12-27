# 电力云平台多口径电量

本地演示使用虚构电站和虚构数据。JSON 电量以 kWh 数字传输。仅上网、下网实绩可填到 0.1 kWh（0.00001 万 kWh），其余电量和计划仍为整数。实绩合计与上网偏差保留有效十分位，整度结果返回整数。

## 数据与权限

- 发电量、发电计划实时取自 `daily`、`plans`。原发电修订、历史和报表保留在站点的 `energy`、`reports` 接口。本模块不会写入这些表。
- 上网月计划在 `metering_plans`。上网、下网、综合厂用、限电标记、限电量及故障损失电量在 `metering_daily`。两表以站点、期间、版本为主键，只追加版本，汇总取每个期间最新的一条。各项独立填报，缺报不从其他读数推算。下网和厂用没有计划。故障损失量直接填报，限电率尚无约定分母，暂不计算。
- 种子覆盖 2026 年 10 至 12 月。每日第一个版本为独立虚构初值，重启保留后续修订。站点路由负责读写事务和角色范围，写入由服务统一开启写事务。本模块不自行提交。
- 模拟角色模式使用请求头 `X-Demo-Role`。`operator` 读写 S1，`reviewer` 只读 S1，`manager` 只读 S1、S2。本机登录模式复用站点路由的授权范围，详情与下载同样受限。

## 接口

以下路径以 `/api/stations/S1/metering` 为前缀。日期使用东八区自然日。年份 1000 至 9999。每个查询参数只传一次。

| 方法和路径 | 说明 |
| --- | --- |
| `GET ?month=2026-11` | 默认 2026-11，返回 `stationId`、当月指标、`days` 和 `snapshot`。 |
| `GET /daily?startDate=2026-11-30&endDate=2026-12-01` | 本站按日报日期查询，返回 `stationId, startDate, endDate, days, snapshot`。可选 `curtailed=true`、`false` 或 `null`。 |
| `GET /daily/2026-11-01` | 返回 `stationId, day, sources`。同一个只读事务中查询当前读数和两份历史。日期非法返回 400，双方均无日报返回 404。 |
| `GET /daily/export?startDate=2026-11-30&endDate=2026-12-01&curtailed=false&unit=wan` | 本站按同样的日期和限电条件导出 CSV，可省略限电条件和单位。 |
| `GET /daily/export?month=2026-11&unit=wan` | 本站整月合并日报 CSV。默认月份 2026-11，默认单位 `kwh`。使用 `wan` 时整度仍显示四位小数，含非零十分位的上下网读数显示五位小数。 |
| `GET /annual?year=2026&startMonth=1&endMonth=12` | 默认 2026 全年。起止月为 1 至 12，可带前导零。返回 `stationId, year, months, total`。包含区间内每个自然月和全区间合计。 |
| `GET /annual-plans` | 本站跨年计划列表，无查询参数。按年度降序返回有发电或上网计划的年份，只含计划与年度备注。 |
| `GET /annual-plans/2026` | 指定年度的完整年报，保留实绩、分析及两类年度备注。 |
| `POST /plans/2027-01`、`PUT /plans/2026-11` | 新增、修订上网月计划，提交 `kwh, version, reason`。 |
| `POST /daily/2027-01-01`、`PUT /daily/2026-11-01` | 新增、修订独立日报，提交 `version, reason` 和至少一个可写字段。 |
| `GET /plans/2026-11/history`、`GET /daily/2026-11-01/history` | 按版本升序返回 `[{before,after,version,reason,role,at}]`。前后值为完整可写字段对象，新增时 `before` 为 null。虚构种子不计入操作历史。 |

### 跨年计划列表

`GET /annual-plans` 返回 `stationId` 和 `years`。每个年度只出现一次，无计划时 `years` 为空数组。按站批读发电月计划和各月最新版上网计划，独立读取年度备注。只有日报或备注的年度不列入。

- 每个年度含 `stationId`、四位字符串 `year`、`months`、`total` 和 `planNotes`。每年按一月至十二月依次列出 `month`（YYYY-MM）、`exportPlanVersion` 和 `metrics`。有上网计划时返回该月最新版本，否则为 null。
- 月份和本年 `total` 下的 `metrics` 均只含 `generation.planKwh` 和 `export.planKwh`。计划以整数 kWh 表示，零计划保留 0，未填为 null。各类计划单独合计，全年均未填的类型合计为 null，不计算跨年合计。
- `planNotes.generation` 与 `planNotes.export` 分别返回最新的 `version` 和 `note`，未登记时为 `{"version":0,"note":null}`。单年查询和备注修订仍使用原有年度路径。

### 核对查询和下载版本

整月及区间查询返回的 `snapshot` 是 64 位小写十六进制摘要。调用 `GET /daily/export` 时沿用同一站点和查询条件，将该值作为 `snapshot` 参数传入。整月摘要包含月报指标与每日记录，区间摘要包含起止日期、限电筛选和筛选前的全部日报。两者都保留缺报、实报零和两类日报各自的版本，即使修订后数值改回也需重新查询。切换 `unit` 可沿用原摘要。

摘要格式无效或重复传入返回 400，数据或条件变化返回 409，请刷新后再导出。兼容旧客户端，省略摘要时直接下载最新数据。查询和下载各自校验站点权限。

汇总模块可在授权后的同一只读事务内调用 `metering.period_versions(db, sid, first, last)`。起止月格式均为 `YYYY-MM`，含首尾月。结果按日期升序列出 `date, generationVersion, version`，后两项为发电与独立日报当前版本，单侧缺报为 null，双方均缺报的日期不列出。

### 指标与示例

月指标含 `month, calendarDays, exportPlanVersion, metrics, analysis`。区间合计含 `calendarDays, metrics, analysis`。月报一次返回四种口径，切换时可使用同一份数据。每项的 `actualKwh`、`dayCount` 分别是已报合计和有值天数。

- 每种电量的计划和实绩在查询区间内分别合计。某一项全缺时该项为 null，已报零保留 0。
- `deviationKwh` 为实绩减计划。任一月份仅有计划或仅有实绩时，区间偏差为 null。两边都空的月份跳过。
- `completionRate` 与 `reports/grid` 的可比月口径一致。对每种电量，只取同月计划大于 0 且实绩已报的月份，实报 0 计入。将这些月的实绩合计除以对应计划合计，转为百分数后四舍五入到两位。没有可比月时返回 null。

S1 初始月报节选，`days` 仅展示首日，完整结果为 30 日。

```json
{
  "stationId": "S1", "month": "2026-11", "calendarDays": 30, "exportPlanVersion": 1,
  "metrics": {
    "generation": {"planKwh": 5616000, "actualKwh": 5459280, "dayCount": 30, "deviationKwh": -156720, "completionRate": 97.21},
    "export": {"planKwh": 5250000, "actualKwh": 4597225, "dayCount": 30, "deviationKwh": -652775, "completionRate": 87.57},
    "import": {"planKwh": null, "actualKwh": 14536, "dayCount": 30, "deviationKwh": null, "completionRate": null},
    "auxiliary": {"planKwh": null, "actualKwh": 72158, "dayCount": 29, "deviationKwh": null, "completionRate": null}
  },
  "analysis": {"limitedDays": 3, "flagDays": 30, "curtailedKwh": 7928, "curtailedDays": 30, "faultLossKwh": 1215, "faultLossDays": 30},
  "days": [
    {"date":"2026-11-01","generationKwh":245184,"generationVersion":1,"version":1,"exportKwh":188541,"importKwh":0,"auxiliaryKwh":2405,"limited":false,"curtailedKwh":0,"faultLossKwh":0}
  ]
}
```

- `analysis` 中 `limitedDays` 为明确标记限电的天数，未报标记时为 null。`flagDays, curtailedDays, faultLossDays` 分别为已报标记、限电量、故障损失电量的天数。
- `days` 对两个日报来源取日期并集。缺失一侧的读数和版本为 null。`generationKwh, generationVersion` 为只读发电数据。`version` 只对应独立日报。可写字段为 `exportKwh, importKwh, auxiliaryKwh, limited, curtailedKwh, faultLossKwh` 及可选对象 `details`。读数和限电标记省略时保留原值，显式 null 清空。每份独立日报须保留至少一项读数、限电标记或明细，含 false 或 0。
- 新增传版本 0，修订传当前版本。电量限 0 至 1000000000 kWh（含两端）。`exportKwh`、`importKwh` 最多一位小数，超过精度会拒绝保存。计划值必填。`limited` 接受布尔值或 null。`reason` 需要非空说明，最多 1000 字符。成功返回 `stationId, period, version` 及完整可写字段。参数错误或无变化返回 400，越权 403，未知记录 404，方法不支持 405，重复新增和过期版本 409，错误体为 `{"error":"记录已变更，请刷新"}` 等。
- 上下网读数的整度部分仍保存在原整数列，非零十分位随该版本的 `metering_daily_details` 保存。查询和修订历史按同版还原原字段，外部 `details` 仍只包含下表中的业务字段。虚构示例 `{"version":0,"exportKwh":1.2,"importKwh":0.1,"reason":"虚构抄表"}` 在万 kWh 下载中分别为 `0.00012` 和 `0.00001`。只修改其他字段会保留原读数，改回整数或清空时新版本不再保留对应十分位。

### 生产日报补充明细

新增或修订独立日报时，可在 `details` 中只提交有变化的子字段。省略整个对象、传空对象或省略某一项均保留对应原值。将子字段设为 `null` 可清除该项。无值字段和空明细对象在响应中省略。仅改明细也需提交当前 `version` 和 `reason`，并产生新的独立日报版本。

| 子字段 | 内容 | 取值 |
| --- | --- | --- |
| `weather` | 天气情况 | 文本，最多 100 字 |
| `irradiationMethod` | 总辐射量计量方式 | 文本，最多 100 字 |
| `irradiationMJPerM2` | 日总辐射量（MJ/m²） | 非负数，最多六位小数 |
| `averageWindMs` | 日平均风速（m/s） | 非负数，最多六位小数 |
| `peakLoadMW` | 日最高负荷（MW） | 非负数，最多六位小数 |
| `externalLossKwh` | 日外部原因及计划检修损失电量 | 整数 kWh，0 至 1000000000 |
| `onDuty` | 出勤人员 | 纯文本，最多 500 字 |
| `brief` | 日生产简报 | 纯文本，最多 1000 字 |
| `note` | 备注 | 纯文本，最多 1000 字 |
| `dispatchLimitLossKwh` | 日调度限负荷损失电量 | 整数 kWh，0 至 1000000000 |
| `equipmentFaultLossKwh` | 日设备故障损失电量 | 整数 kWh，0 至 1000000000 |

日调度限负荷损失电量与日设备故障损失电量分别选填。两项不从 `curtailedKwh`、`faultLossKwh` 或限电标记推算，不反写旧读数，也不参与原有合计。未填留空，实报零保留 0。示例中 `{"details":{"dispatchLimitLossKwh":462,"equipmentFaultLossKwh":0}}` 对应 0.0462 和 0.0000 万 kWh。

文本去除首尾空白，出勤人员、简报和备注可保留内部分行。以下为虚构修订，更新计量方式和损失电量并清除备注。

```json
{
  "version": 1,
  "reason": "虚构日报复核",
  "details": {"irradiationMethod": "虚构倾斜面", "externalLossKwh": 0, "note": null}
}
```

模块初始化时创建附表 `metering_daily_details`。用站点、日期、版本关联独立日报，在同一事务保存该版完整的非空明细。旧版不回填，发电日报和上网月计划不变。月报和区间的 `days[]`、详情的 `day`、修订历史的 `before` 和 `after` 按各自版本读取明细。日报快照随版本更新。

月度生产统计复用按月分组的日报，取各日最新版本的 `details.externalLossKwh`。只合计已填值，实报零计一天。整月缺报时 `statistics.external[月份]` 的 `kwh` 为 null、`days` 为 0，不用故障损失或限电量代填。

### 生产日报区间、详情和合并导出

区间按东八区日报日期取数，填报与修订时刻不影响日期归属。`startDate` 和 `endDate` 均须填写有效的 `YYYY-MM-DD`，可同日、跨月或跨年。本机单次查询和导出最多 366 个自然日，包含起止两天。列表的 `days` 与月报同结构，按日期升序，只返回至少一侧有记录的日期。没有匹配时返回空数组，导出只含表头。

`curtailed` 只匹配最新独立日报的 `limited` 标记，省略表示全部。传小写 `true` 查限电，`false` 查明确未限电，`null` 查标记未填（含只有发电日报的日期）。限电量与该标记独立，限电量为零也可标记限电。

区间和整月两种导出参数互斥。`month` 不能与起止日期或 `curtailed` 同传。仅传 `unit` 或不传参数仍按原默认月份导出。区间列表不接受 `month` 或 `unit`。日期缺一端、倒序、超出天数、无效筛选、重复或未知参数均返回 400。

详情的 `day` 与月报中同一自然日的记录结构相同。`sources.generation` 对应发电日报，取 `daily` 当前值和 `revisions` 历史。`sources.independent` 对应独立电量日报，取 `metering_daily` 最新版本及历史。两份来源各自返回 `{name, history}`，未报的来源为 null，已报且无操作记录时历史为空数组。历史按版本升序排列，发电修订前后值使用 `before.generationKwh` 和 `after.generationKwh`。两个版本独立计数，原发电与独立日报的历史接口保持不变。

两种导出均使用查询时的最新数据，按日期升序，两份来源同日只占一行。缺报读数与版本留空，实报零保留数值，限电标记区分限电、未限电和空白。文件为带 BOM 的 UTF-8，不含修订原因。整月下载保留原文件名和整个自然月的记录。区间下载只含满足条件的行，文件名含站点、起止日期、限电条件和单位，例如 `S1-2026-11-30-2026-12-01-daily-false-wan.csv`。

筛选结果没有明细时，CSV 维持原 11 列。任一天有明细时，在独立电量日报版本后按上表顺序追加天气至备注的 9 列。任一天填报调度限负荷或设备故障损失时，再在末尾追加这两列。无值留空，三项损失电量跟随下载单位，其他明细保持原单位。文本按普通单元格导出，简报内的换行保留在同一单元格。

## 本地验收

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

在已挂载模块的独立新库中可按以下步骤验证。

1. 读取 S1 的 2026-11 月报和全年报表，核对上示数据及全年上网计划 16060451、实绩 14705179 kWh。11 月 1 日下网为 0，9 日厂用为 null。
2. 向 `PUT /plans/2026-11` 提交 `{"version":1,"kwh":4597225,"reason":"虚构计划调整"}`，上网完成率变为 100%。重复提交得到 409。
3. 向 `PUT /daily/2026-11-01` 提交 `{"version":1,"exportKwh":188542,"reason":"虚构复核"}`，当月和全年上网实绩各增加 1 kWh。查两条历史，确认版本 2 及前后值。重启后结果保留。发电、下网、厂用和 S2 不变。
4. 向原接口 `PUT /api/stations/S1/energy/2026-11-01` 提交 `{"version":1,"kwh":245203,"reason":"虚构发电复核"}`，本月发电实绩变为 5459299 kWh，其余口径不变。使用只读角色写入返回 403。
5. 读取 `GET /daily/2026-11-01`，两份来源均为版本 2，各有一次修订。下载 `GET /daily/export?month=2026-11&unit=wan`，应有 30 行明细，首日发电 24.5203、上网 18.8542、下网 0.0000 万 kWh，9 日综合厂用留空。
6. 分别读取 `/daily` 和 `/daily/export`，使用 `?startDate=2026-11-30&endDate=2026-12-01&curtailed=false`，两者均含 11 月 30 日和 12 月 1 日两行。改为 `curtailed=null` 后列表为空，导出只有表头。
