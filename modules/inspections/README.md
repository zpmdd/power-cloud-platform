# 电力云平台 · 巡检统计与追溯

以下站点、方案、角色和任务均为虚构样例。巡检统计只读站点现有的 `tasks` 和 `plans(sid)`。初始化不建表、不生成任务。派单、填报、退回和归档仍使用[站点任务接口](../../services/api/README.md)。

## 查询

统一前缀为 `/api/stations/{sid}/inspections`。请求携带 `X-Demo-Role`。演示角色 `operator` 和 `reviewer` 可查 S1，`manager` 可查 S1 和 S2。以下接口均为只读。

| GET 示例 | 响应 |
| --- | --- |
| `/api/stations/S1/inspections?planId=S1-P1&month=2026-11` | `{stationId, summary, items}`。任务按创建顺序倒序排列，与站点任务列表一致 |
| `/api/stations/S1/inspections/report?year=2026` | `{stationId, summary, byPlan, byMonth}`。两组分别按方案、派单月汇总 |
| `/api/stations/S1/inspections/{id}/history` | 单条任务的完整字段和 `history` 数组，使用列表中的任务 `id`，不接受筛选参数 |

列表与报表接受相同的可选参数。省略筛选时读取该站全部任务，新派任务随即可见。每个参数只能提供一个非空值，多个条件取交集。

| 参数 | 规则 |
| --- | --- |
| `planId` | 使用 `GET /api/stations/{sid}/plans` 的 `id` |
| `status` | 当前状态为 `assigned` 已派单、`submitted` 待审核、`returned` 已退回或 `archived` 已归档 |
| `year`、`month`、`startDate` 与 `endDate` | 年度、月份、日期范围三选一。示例为 `year=2026`、`month=2026-11` 或 `startDate=2026-11-01&endDate=2026-11-30`。日期范围含首尾，可只指定一端 |

时间按东八区派单日筛选。11 月派单、12 月归档的任务，查询 11 月时显示当前归档状态及全部退回次数。若需查看某次退回的具体日期和原因，读取该任务的历史。

## 响应字段

下面是虚构任务两次退回、三次提交后归档的列表示例。

```json
{
  "stationId": "S1",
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

- `items` 保留任务当前字段，`result` 为最近一次填报结果。另附派单时间、最后动作时间、提交次数和退回次数。历史接口在这些字段上增加 `history: [{action, role, at, note}]`。按原始动作顺序展示，包括同秒操作。每次重新提交都保留先前的结果和审核意见。
- `summary.total` 为筛选后的任务数。四个 `byStatus` 数值之和等于 `total`。`byStatus.returned` 仅统计当前待补充的任务，`returnedTaskCount` 统计曾被退回的任务，`returnCount` 累加每一次退回。
- `executedCount` 统计至少提交过一次的任务，重复提交只计一项。`executionRate` 和 `archiveRate` 分别用已执行数和已归档数除以 `total`，按 0 到 100 的百分数返回，保留至多两位小数。无任务时计数为 0，两项比例为 `null`。
- 报表的 `byPlan` 每行含 `planId`、`planName` 和全部汇总字段，保留筛选范围内没有任务的方案。`byMonth` 每行含 `month` 和全部汇总字段，仅列有匹配任务的月份，按月份升序。两组的汇总字段都直接放在行内。

失败响应为 `{"error":"说明"}`。参数无效或方案不属于所选站点返回 400。无站点权限或向本模块提交写操作返回 403。任务不存在、任务属于其他站点或路径无效返回 404。

## 验收

在仓库根目录运行独立测试，使用 Python 3.9 标准库和内存数据库。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/inspections -v
```

服务挂载此模块后，在空的虚构演示库中按以下步骤核对。

1. 用 `operator` 向 `POST /api/stations/S1/tasks` 发送 `{"planId":"S1-P1"}`，记下返回的 `id` 和 `version`。查询 `GET /api/stations/S1/inspections?status=assigned`，应看到新任务。
2. 向 `POST /api/stations/S1/tasks/{id}/actions` 依次发送 `submit → return → submit → return → submit → archive`。提交使用 `operator`，审核使用 `reviewer`。每步带上一步返回的版本，例如第一步发送 `{"action":"submit","version":1,"note":"虚构巡检结果"}`。
3. 用实际派单月份查询列表与报表，核对汇总相同，方案 S1-P1 已归档 1 项、退回共 2 次。历史应有 7 条动作，包含派单和两次审核退回的说明。
4. 以 `manager` 在 S2 查询同一任务的历史，应返回 404。以 `operator` 查询 S2 报表，应返回 403。
