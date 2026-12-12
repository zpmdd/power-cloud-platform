# 电力云平台 · 不安全事件与安全工器具

本地虚构样例，仅演示登记、记录流转和日期提示。角色、流程、周期范围和提醒窗口均为演示约定。无现场处置指导、领用授权、自动通知或合规判定。台账不包含文件导入、图片或检验证明。

## 接口

以 `/api/stations/{sid}/equipment` 为前缀。请求头 `X-Demo-Role` 指定模拟角色，写入使用 JSON。运行员 `operator` 和审核员 `reviewer` 可访问 S1，管理者 `manager` 只读 S1、S2。服务统一管理事务。写入成功返回最新详情，失败返回 `{"error":"错误说明"}`。参数或本站编号重复为 400，越权为 403，当前站点找不到记录为 404，版本冲突或步骤错误为 409。

| 方法 | 子路径 | 说明 |
| --- | --- | --- |
| GET | 根路径 | 本站概览 `{stationId,asOf,warningDays,events,tools}`，两张列表不含历史 |
| GET | `/events` | 按发生时间倒序，支持 `project`、`q`、`month=2026-11`、`type`、`status` |
| GET | `/tools` | 按下次校验日期升序，未登记排最后。支持 `project`、`q`、`status`、`dueStatus` |
| GET | `/events/{id}` 或 `/tools/{id}` | 单条详情，含按版本升序的 `history` |
| POST | `/events` 或 `/tools` | 运行员登记，版本从 1 开始 |
| POST | `/events/{id}/actions` | 按角色和阶段提交 `{version,action,note}`，备注必填 |
| PUT | `/tools/{id}` | 运行员传当前整数 `version` 和变更字段，未传字段保留 |

两种列表返回 `{stationId,asOf,warningDays,projects,items}`。日期 `asOf` 按东八区服务时间确定。项目部选项 `projects` 为本站对应台账的全部项目部。各筛选项组合生效，省略表示不限。项目部精确匹配，关键词 `q` 在项目部及事件描述或工器具文本字段内做不区分大小写的子串匹配。空值、重复参数或未知筛选项返回 400。

## 事件登记和跟踪

虚构示例 `POST /events`，四项必填。类型支持 `person` 人身、`equipment` 设备、`fire` 火灾、`environment` 环境、`nearMiss` 未遂及 `other` 其他。发生时间为东八区，可省秒和 `+08:00`，不得晚于当前时间。

```json
{"project":"示例一部（虚构）","type":"equipment","description":"工具柜编号牌脱落（虚构）","occurredAt":"2026-11-08T08:45"}
```

响应在请求字段上增加 `id,stationId,version,status,completedAt,actions,history`。时间戳带 `+08:00`。完成时间仅在结案后写入，其余为 null。`actions` 列出当前角色可用的动作。每个历史项含 `version,action,status,role,at,note`。列表条目省略历史。描述和处理记录最多 1000 字。

| 角色 | 动作 | 原状态 | 新状态 |
| --- | --- | --- | --- |
| 运行员 | 登记时自动 report | 新建 | reported |
| 运行员 | analyze 初步分析 | reported | analyzed |
| 运行员 | investigate 调查记录 | analyzed | investigated |
| 运行员 | plan 措施记录 | investigated | planned |
| 运行员 | submit 提交落实记录 | planned 或 returned | submitted |
| 审核员 | return 退回补充 | submitted | returned |
| 审核员 | evaluate 记录评估 | submitted | evaluated |
| 审核员 | close 结案 | evaluated | closed |

## 工器具台账

虚构示例 `POST /tools`。项目部、名称、编号、状态和月数必填。编号最多 40 字，站内忽略大小写唯一。状态为 `stored` 在库、`testing` 送检或 `retired` 报废。备注最多 1000 字，其他普通文本最多 80 字。

```json
{"project":"示例一部（虚构）","name":"防护面罩（虚构）","code":"DEMO-A","model":"示例型","location":"示例柜（虚构）","serialNumber":"DEMO-X","remarks":"样例（虚构）","status":"stored","cycleMonths":1,"lastCheckDate":"2024-01-31"}
```

响应增加 `id,stationId,version,nextCheckDate,daysRemaining,dueStatus,history`。每次维护保存全量台账字段和当时计算的下次日期，以及 `version,role,at`。检验周期为 1 至 120 个自然月，校验日期可空且不能晚于今天。相加后目标月无同一日则取月末，示例下次为 2024-02-29。周期或日期变更后自动重算。显式传 null 清空日期，保留旧版本记录。

每次读取按当日重算距下次校验的自然日数，负数为 `overdue`，零为 `today`，1 至 30 天为 `soon`，超过 30 天为 `later`。没有校验日期为 `missing`，此时下次日期和剩余天数均为 null。提示与台账状态独立，日期仅用于查看和筛选。

## 本地验收

在仓库根目录执行 `PYTHONPATH=services/api:. python3 -m unittest discover -s modules/equipment -v`。测试使用内存库和临时库。HTTP 用例仅在测试进程内注册模块，使用真实服务处理器和随机回环端口。

1. 在 S1 用运行员登记上述事件。按 `GET /events?month=2026-11&status=reported&type=equipment` 查回，向该事件动作路径发送 `{"version":1,"action":"analyze","note":"分析记录（虚构）"}`。应返回版本 2，重发旧版本为 409。
2. 新库用审核员对 `/events/S1-E2/actions` 提交 `{"version":5,"action":"return","note":"补充记录（虚构）"}`。运行员提交 submit，审核员依次 evaluate 和 close，每步传最新版本和说明，详情应保留退回和重提记录。
3. 新增上述工器具，再用 `{"version":1,"cycleMonths":13}` 修改。下次日期变为 2025-02-28，详情保留两版。相同版本并发维护只接受一次。
4. 管理者读取 S2，确认无 S1 记录，写入应返回 403。运行员请求 S2 应返回 403，在 S1 查找 S2 编号应返回 404。
