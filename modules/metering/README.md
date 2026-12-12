# 电力云平台多口径电量

本地演示使用虚构电站和虚构数据。所有电量以整数 kWh 传输，1 kWh 等于 0.0001 万 kWh。先按 kWh 合计，展示万 kWh 时保留四位小数。

## 数据与权限

- 发电量、发电计划实时取自 `daily`、`plans`。原发电修订、历史和报表保留在站点的 `energy`、`reports` 接口。本模块不会写入这些表。
- 上网月计划在 `metering_plans`。上网、下网、综合厂用、限电标记、限电量及故障损失电量在 `metering_daily`。两表以站点、期间、版本为主键，只追加版本，汇总取每个期间最新的一条。各项独立填报，缺报不从其他读数推算。下网和厂用没有计划。故障损失量直接填报，限电率尚无约定分母，暂不计算。
- 种子覆盖 2026 年 10 至 12 月。每日第一个版本为独立虚构初值，重启保留后续修订。站点路由负责读写事务和角色范围，写入在 `BEGIN IMMEDIATE` 内完成。本模块不自行提交。
- 请求头 `X-Demo-Role` 使用本机模拟角色。`operator` 读写 S1，`reviewer` 只读 S1，`manager` 只读 S1、S2。

## 接口

以下路径以 `/api/stations/S1/metering` 为前缀。日期使用东八区自然日。年份 1000 至 9999。每个查询参数只传一次。

| 方法和路径 | 说明 |
| --- | --- |
| `GET ?month=2026-11` | 默认 2026-11，返回 `stationId`、当月指标和 `days`。 |
| `GET /annual?year=2026&startMonth=1&endMonth=12` | 默认 2026 全年。起止月为 1 至 12，可带前导零。返回 `stationId, year, months, total`。包含区间内每个自然月和全区间合计。 |
| `POST /plans/2027-01`、`PUT /plans/2026-11` | 新增、修订上网月计划，提交 `kwh, version, reason`。 |
| `POST /daily/2027-01-01`、`PUT /daily/2026-11-01` | 新增、修订独立日报，提交 `version, reason` 和至少一个可写字段。 |
| `GET /plans/2026-11/history`、`GET /daily/2026-11-01/history` | 按版本升序返回 `[{before,after,version,reason,role,at}]`。前后值为完整可写字段对象，新增时 `before` 为 null。虚构种子不计入操作历史。 |

月指标含 `month, calendarDays, exportPlanVersion, metrics, analysis`。区间合计含 `calendarDays, metrics, analysis`。月报一次返回四种口径，切换时可使用同一份数据。每项的 `actualKwh`、`dayCount` 分别是已报合计和有值天数。计划或实绩全缺返回 null，已报零保留 0。偏差为实绩减计划，完成率为合计实绩除以合计计划的百分数，四舍五入到两位。零计划无完成率。合计跳过两边都空的月份，任一月仅有一边时，合计偏差、完成率均为 null。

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
- `days` 对两个日报来源取日期并集。缺失一侧的读数和版本为 null。`generationKwh, generationVersion` 为只读发电数据。`version` 只对应独立日报。可写字段为 `exportKwh, importKwh, auxiliaryKwh, limited, curtailedKwh, faultLossKwh`。省略字段保留原值，显式 null 清空该项。须保留至少一项，含 false 或 0。
- 新增传版本 0，修订传当前版本。电量限 0 至 1000000000 整数 kWh。计划值必填。`limited` 接受布尔值或 null。`reason` 需要非空说明，最多 1000 字符。成功返回 `stationId, period, version` 及完整可写字段。参数错误或无变化返回 400，越权 403，未知记录 404，方法不支持 405，重复新增和过期版本 409，错误体为 `{"error":"记录已变更，请刷新"}` 等。

## 本地验收

仓库根目录执行内存库测试，Python 3.9 标准库即可。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/metering -v
```

在已挂载模块的独立新库中可按以下步骤验证。

1. 读取 S1 的 2026-11 月报和全年报表，核对上示数据及全年上网计划 16060451、实绩 14705179 kWh。11 月 1 日下网为 0，9 日厂用为 null。
2. 向 `PUT /plans/2026-11` 提交 `{"version":1,"kwh":4597225,"reason":"虚构计划调整"}`，上网完成率变为 100%。重复提交得到 409。
3. 向 `PUT /daily/2026-11-01` 提交 `{"version":1,"exportKwh":188542,"reason":"虚构复核"}`，当月和全年上网实绩各增加 1 kWh。查两条历史，确认版本 2 及前后值。重启后结果保留。发电、下网、厂用和 S2 不变。
4. 向原接口 `PUT /api/stations/S1/energy/2026-11-01` 提交 `{"version":1,"kwh":245203,"reason":"虚构发电复核"}`，本月发电实绩变为 5459299 kWh，其余口径不变。使用只读角色写入返回 403。
