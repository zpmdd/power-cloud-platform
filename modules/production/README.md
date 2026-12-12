# 电力云平台 · 生产计划任务

本机演示使用虚构的计划、执行项、站点和填报数据。每站预置两份只读生产方案，每份定义一项工作及其执行项。操作员手动下达工单，提交执行结果，审核员可退回补充或归档。维护页可筛选工单和查看历次填报。周期用于校验计划开始月份，不会自动派单。

## 接口

前缀为 `/api/stations/{sid}/production`。巡检使用站点下独立的 `/plans` 和 `/tasks`，两类 ID 和工单不可混用。每次请求用 `X-Demo-Role` 指定演示角色。操作员 `operator` 和审核员 `reviewer` 可读 S1，管理者 `manager` 只读 S1 和 S2。角色仅供本机模拟。

| 请求 | 参数及返回 |
| --- | --- |
| GET 前缀本身 | 返回 `{stationId, plans, tasks}`，包含本站全部生产方案和任务 |
| GET `/plans` | 方案数组，按 ID 排序。可按 `category`、`q` 查询 |
| GET `/plans/{id}` | 单个方案，字段为 `id, stationId, name, title, category, cycle, months, items` |
| GET `/tasks` | 任务数组，后下达的排在前面。支持 `category, q, planId, status, year, month` |
| GET `/tasks/{id}` | 单个工单，包含下达时的执行项、最新填报和完整历史 |
| POST `/tasks` | 仅 operator。发送 `{"planId":"S1-PP1"}`，也可同时提供 `startDate`、`endDate`。返回已下达的工单 |
| POST `/tasks/{id}/actions` | 发送 `action, version, note`，提交时可带 `itemResults`。返回更新后的完整工单 |

列表筛选按条件交集处理，未选条件直接省略。每个参数只传一次。`q` 按方案名称或工作任务标题做子串匹配。`category`、`planId`、`status` 精确匹配。`year` 和 `month` 按计划开始日期筛选，例如 `GET /tasks?year=2026&month=2026-11&status=submitted`。无匹配结果返回 `[]`。

写入使用 JSON。成功直接返回对象，失败返回 `{"error":"说明"}`。参数错误返回 400，越权返回 403，本站找不到方案或任务返回 404。状态或版本冲突返回 409，前端应重新读取详情并核对最新记录。

## 方案与填报

`name` 为生产计划名称，`title` 为工作任务，`cycle` 为周期，`months` 是允许开始的月份整数数组。计划日期为 `YYYY-MM-DD`，结束日期不得早于开始日期。省略两者时采用 2026 年 11 月整月。下达后方案名称保存在 `planName`，工作任务、类别、周期和执行项也随工单保存。

每个执行项都有 `id, label, type`。提交时，`note` 是必填的结果说明，`itemResults` 按执行项 ID 填值。只能提交本工单定义的执行项，退回后须重新完整提交。说明和文本项不超过 1000 字，去除首尾空白后不能为空。

| 虚构方案 | 执行月份 | 填报规则 |
| --- | --- | --- |
| S1-PP1 月度生产资料计划 | 每月 | `summary` 为 `text`。单个文本项可省略整个 `itemResults`，此时用 `note` 填入 |
| S1-PP2 季度培训计划 | 2、5、8、11 月 | `attendees` 是 `integer`，取值在 `min` 和 `max` 之间，含边界。`record` 是 `choice`，从 `options` 中选一个值 |

## 虚构验收示例

1. 用 operator 读取 `GET /plans/S1-PP2`，然后向 `POST /tasks` 发送 `{"planId":"S1-PP2","startDate":"2026-11-15","endDate":"2026-11-26"}`。预期收到如下结构，工单 ID 和时间由服务生成。

```json
{
  "id": "prod-00000000000000000000000000000001",
  "stationId": "S1",
  "planId": "S1-PP2",
  "planName": "季度培训计划（虚构）",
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
    {"action": "assign", "role": "operator", "at": "2026-11-15T09:00:00+08:00", "note": "季度培训计划（虚构）"}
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

统一服务负责调用 `initialize(db)`，校验站点权限并在写入前开启事务。模块只使用 `production_plans` 和 `production_tasks`。在仓库根目录运行以下命令即可用 Python 3.9 标准库验证，测试使用独立内存库及自动清理的临时库。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/production -v
```
