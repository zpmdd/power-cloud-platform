# 电力云平台电量报表

报表按站点和东八区自然月读取月计划 `plans` 与当前日报 `daily`，电量单位为整数 kWh。每次查询使用同一条 SQL 读取两个来源。无需创建报表表或刷新缓存。本文数据全部为虚构样例。

## 查询

请求头 `X-Demo-Role` 沿用本机演示角色。站点路由允许 `operator`、`reviewer` 查询 S1，允许 `manager` 查询 S1、S2。报表只读，响应为 JSON。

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

## 指标和空值

| 字段 | 计算和展示 |
|---|---|
| `planKwh`、`hasPlan` | 期间内已有月计划之和。无计划时返回 0 和 false，已下达零计划时为 0 和 true。 |
| `actualKwh`、`hasData`、`dayCount` | 日报当前值之和、是否有日报、已报天数。无日报时返回 0、false、0。实报为零仍计入天数。部分填报按已报值合计。 |
| `deviationKwh` | 实际减计划，负数表示低于计划。缺少可比数据时为 null。 |
| `completionRate` | 实际合计除以计划合计再乘 100，四舍五入至两位小数。数值 97.21 表示 97.21%。计划合计为零或缺少可比数据时为 null。 |

累计时跳过计划和日报都没有的月份。期间内若有月份只有计划或只有日报，保留各项合计，偏差和完成率均返回 null，避免跨月错配。整段期间为空时也返回 null。前端可根据 `hasPlan`、`hasData` 和 null 展示缺失项，保留已填报的零值。

## 验收

在仓库根目录运行独立测试。测试在内存数据库中临时注册模块，不改演示库。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/reports -v
```

在已注册 `reports` 的全新虚构演示库中可按以下步骤核对。

1. 查询 S1 月报和同月 `GET /api/stations/S1/energy?month=2026-11`。核对计划和 30 条日报之和。年报应有 92 条日报，全年计划 17222400，实际 16917168，完成率 98.23%。
2. 以 `operator` 调用 `PUT /api/stations/S1/energy/2026-11-01`，发送 `{"version":1,"kwh":401904,"reason":"虚构复核"}`。再次查询，11 月实际应为 5616000，完成率 100%。11 月和 12 月的累计实际均增加 156720，10 月和 S2 保持不变。重复提交相同版本应返回 409。
3. 查询 2027 年 1 月和全年，确认缺报标记、空偏差和空完成率。以 `operator` 查询 S2 年报应返回 403，以 `manager` 查询可读。
