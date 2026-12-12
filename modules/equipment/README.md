# 电力云平台 · 不安全事件与安全工器具

本地虚构样例，演示登记、记录流转、事件与工器具批量导入和日期提示。角色、流程、导入格式、周期范围和提醒窗口均为演示约定。无现场处置指导、领用授权、自动通知或合规判定。台账不包含图片或检验证明。

## 接口

以 `/api/stations/{sid}/equipment` 为前缀。演示模式使用请求头 `X-Demo-Role`，本机账号模式沿用登录后的统一请求，访问范围还受授权站点限制。运行员 `operator` 和审核员 `reviewer` 可访问 S1，管理者 `manager` 只读 S1、S2。写入使用 JSON，服务统一管理事务。写入成功返回最新详情，失败返回 `{"error":"错误说明"}`。参数无效或单条维护重号为 400，越权为 403，当前站点找不到记录为 404，版本冲突或步骤错误为 409。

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

## CSV 批量导入

本地演示只新增本站的虚构记录，不覆盖既有台账。后台“事件与工器具”下的两个页签各有独立导入入口和批次列表。仅运行员可预检和确认，各角色可在授权站点下载样表、查阅批次。文件采用 UTF-8，可带 BOM，最多 24 KiB、100 条数据。保留表头及顺序，含逗号、换行的单元格按 CSV 规则加双引号。忽略空行，行号按记录起始物理行计。

**样表含虚构示例行，请替换后再导入。** 两类下载各含 2 条虚构记录。本机试验可直接使用原样表，预检通过并确认后，示例也会写入本站台账。若提示首行表头不符，请在当前导入窗口重新下载对应样表。不安全事件为 4 列，工器具为 10 列。保留列名和顺序，替换示例行后重新选择文件。

| 方法 | 不安全事件 | 工器具 | 说明 |
| --- | --- | --- | --- |
| GET | `/event-imports/template` | `/imports/template` | 下载带两条虚构记录的 CSV 样表 |
| POST | `/event-imports/preview` | `/imports/preview` | 发送 `{"csv":"样表全文"}`，只检查，不保存 |
| POST | `/event-imports/confirm` | `/imports/confirm` | 发送 `{"csv":"原预检全文","version":"预检返回的版本"}`，返回已入库批次详情 |
| GET | `/event-imports` | `/imports` | 返回 `{stationId,items}`，成功批次按入库顺序倒序排列，摘要不含 rows |
| GET | `/event-imports/{id}` | `/imports/{id}` | 按站点和类别回查入库快照，含原行号和当前记录关联 |

预检返回 `{stationId,total,valid,invalid,duplicates,rows,version}`。重复数按受影响的行计，已含在错误行数内。文件结构无法解析、模板混用或请求多传字段时返回 400。可解析的逐行错误随 200 响应返回，任一行出错则版本为 null，整批不可提交。

确认时按站点、类别和预检原文核对版本，并在写事务内再次校验全部字段和本站重复项。预检通过后修改内容或并发登记相同记录时返回 409，重新预检后再确认。任一行或批次记录写入失败时整批回滚。复用现有 `equipment_records` 表，事件与工器具的批次分别以 `event-imports` 和 `imports` 类型保存，无需更改旧表。详情含 `id,stationId,at,role,version,total,imported,rows`，后续流转或维护不改变入库快照。服务不保存源文件或文件名。

### 不安全事件

从“导入事件 CSV”下载虚构样表。只接收下列四列，全部必填。项目部最多 80 字，描述最多 1000 字。类型填写人身、设备、火灾、环境、未遂或其他。发生时间按东八区填写，可用空格或 `T` 分隔日期和时间，秒及 `+08:00` 可省略，不得晚于当前时间。

```csv
项目部,事件类型,发生时间,事件描述
示例一部（虚构）,设备,2026-11-23 08:15,资料柜标签褪色（虚构）
示例一部（虚构）,环境,2026-11-24 09:30,档案室墙角有水迹（虚构）
```

事件没有业务编号。本地演示按本站项目部、类型、规范到秒的发生时间和描述四项完全相同判重。去掉字段首尾空白，文本保留大小写。文件内重复行均标出对应行号，本站已有事件包括手工登记及已结案事件。只在导入时查重，单条登记接口沿用原规则。预检行含 `line,project,typeLabel,occurredAt,description,errors`，字段有效时会返回类型编码、规范时间和初始状态。

确认复用单条登记，生成 `events` 记录，初始 `status=reported`、`version=1`、`completedAt=null`。仅按实际确认时间记录一次运行员登记，文件不能指定站点、状态、完成时间或处理历史。批次行保留 `line,eventId`、四个登记字段、状态、完成时间和版本。用 `GET /events/{eventId}` 查看最新处理进展。列表切到首行发生月，跨月记录可从批次直接回查。安全管理周报、月报的本站概览和 CSV 导出按事件发生日计数，显示当前状态。按项目部筛选时沿用原报表范围。

### 工器具

状态填写在库、送检或报废，周期为整数月，日期为 `YYYY-MM-DD` 或留空。预检行含 `line,code,name,project,errors`，字段合法时还含规范化台账字段和计算出的下次校验日期。文件内所有同号行和本站已有编号都会标出，编号去除首尾空白后忽略大小写。批次行保留入库快照、`line` 和 `toolId`。用 `GET /tools/{toolId}` 查看当前台账。

## 本地验收

在仓库根目录执行 `PYTHONPATH=services/api:. python3 -m unittest discover -s modules/equipment -v`。测试使用内存库和临时库。HTTP 用例使用真实服务处理器、临时账号数据和随机回环端口。

1. 在 S1 用运行员登记上述事件。按 `GET /events?month=2026-11&status=reported&type=equipment` 查回，向该事件动作路径发送 `{"version":1,"action":"analyze","note":"分析记录（虚构）"}`。应返回版本 2，重发旧版本为 409。
2. 新库用审核员对 `/events/S1-E2/actions` 提交 `{"version":5,"action":"return","note":"补充记录（虚构）"}`。运行员提交 submit，审核员依次 evaluate 和 close，每步传最新版本和说明，详情应保留退回和重提记录。
3. 新增上述工器具，再用 `{"version":1,"cycleMonths":13}` 修改。下次日期变为 2025-02-28，详情保留两版。相同版本并发维护只接受一次。
4. 管理者读取 S2，确认无 S1 记录，写入应返回 403。运行员请求 S2 应返回 403，在 S1 查找 S2 编号应返回 404。
5. 在尚未导入过样表的 S1 下载虚构样表，把第二条编号改成第一条的小写形式。应提示两处重号且不可确认。选回原样表，预检通过后确认，查看两条入库记录。再次预检原样表应提示本站重号。修改一条台账编号，核对导入记录和当前详情分别显示旧编号与新编号。
6. 在不安全事件页签下载样表。将发生时间分别改为 `2026-11-30 23:59:59` 和 `2026-12-01 00:00`。预检通过后确认，核对两条事件均为已登记，工器具导入记录不变。检查本站安全概览和导出，`2026-W49` 增加两起事件，11 月、12 月各增加一起。推进第一条事件后，批次保留已登记，当前详情和报表显示最新状态。重复确认原批次应返回 409。
