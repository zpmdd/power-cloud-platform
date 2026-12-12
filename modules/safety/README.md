# 电力云平台 · 安全检查与隐患治理

所有示例均为虚构。本机演示前缀为 `/api/stations/{sid}/safety`。传入 `X-Demo-Role`，POST 使用 JSON。操作员 `operator`、复查人 `reviewer` 限 S1，`manager` 可只读 S1 和 S2。服务统一校验站点并管理事务。返回单条对象、数组或统计对象，出错返回 `{"error":"说明"}`。

## 检查和隐患

| 请求 | 用途 |
| --- | --- |
| GET /inspections、GET /hazards | 列表，按登记顺序倒序，默认全部日期 |
| GET /inspections/{id}、GET /hazards/{id} | 单条含完整历史 |
| POST /inspections | 操作员制订检查计划 |
| POST /inspections/{id}/actions | 操作员执行 `execute`，复查人归档 `archive` |
| POST /hazards | 操作员独立上报或关联检查登记、指定责任人和期限 |
| POST /hazards/{id}/actions | 操作员提交整改 `submit`，复查人退回 `return` 或验收销号 `archive` |

列表可传 `status`、`project`（项目部精确匹配）、`q`（编号、项目部、检查单位、内容、结果、位置、责任人或整改说明，子串匹配）、`month=2026-11` 或 `week=2026-W45`。时间筛选按实际检查日，待执行时按计划日，隐患按发现日。隐患可传 `inspectionId` 查询某次检查下的所有隐患，如 `GET /hazards?inspectionId=S1-I1&status=registered`。

写入成功返回处理后的单条记录，字段和列表项、详情一致。

- 共有字段为字符串 `id,stationId,project,status`、整数 `version`、归档时间 `archivedAt`（未归档为 null）以及按版本递增的 `history:[{action,role,at,note}]`。时间带 `+08:00`。每次动作版本加一，最新版本等于历史条数。
- 检查另有 `unit,content,plannedDate,checkedDate,result`。初始 `checkedDate` 为 null、`result` 为空串。状态从 `planned` 到 `executed` 再到 `archived`。
- 隐患另有 `inspectionId,location,description,owner,foundDate,dueDate,rectification`。独立上报的 `inspectionId` 为 null。`rectification` 初始为空串，提交后保留最新整改说明。状态从 `registered` 到 `submitted`，复查通过后为 `archived`。退回变为 `returned`，再次提交方可复查。
- 日期用 `YYYY-MM-DD`，检查日与发现日不能晚于今天，期限不能早于发现日。文本去除首尾空白，输入上限 1000 个字符。项目部可省，归档时说明可省。其余动作说明必填。
- 参数错误返回 400，越权 403，资源不存在或编号属于另一站 404，版本过期、动作顺序错误或关联隐患未全部销号时归档检查返回 409。冲突后重新获取详情。

## 示例与验收

1. 用 operator 请求 `POST /inspections`，传 `{"project":"示例三部（虚构）","unit":"检查组（虚构）","content":"标识检查（虚构）","plannedDate":"2026-11-03"}`。保存返回的检查编号 I，初始版本为 1。
2. 请求 `POST /inspections/{I}/actions`，传 `{"action":"execute","version":1,"checkedDate":"2026-11-04","note":"标识需更新（虚构）"}`。检查版本变为 2。
3. 请求 `POST /hazards`，将下方 I 替换为检查编号，保存返回的隐患编号 H。关联时继承检查的项目部与实际检查日。独立上报时去掉 `inspectionId`，传 `"foundDate":"2026-11-04"`，可另传 `project`。

```json
{"inspectionId":"I","location":"示例区（虚构）","description":"标识模糊（虚构）","owner":"示例组（虚构）","dueDate":"2026-11-08"}
```

4. 此时 reviewer 对检查归档应返回 409。依次向 `POST /hazards/{H}/actions` 发送以下请求。

| 角色 | 请求体 | 预期状态、版本 |
| --- | --- | --- |
| operator | `{"action":"submit","version":1,"note":"已更换（虚构）"}` | submitted 2 |
| reviewer | `{"action":"return","version":2,"note":"请补充复核记录（虚构）"}` | returned 3 |
| operator | `{"action":"submit","version":3,"note":"已补充复核记录（虚构）"}` | submitted 4 |
| reviewer | `{"action":"archive","version":4,"note":"复查通过（虚构）"}` | archived 5 |

5. 用 reviewer 向 `POST /inspections/{I}/actions` 传 `{"action":"archive","version":2}`。确认检查归档、隐患历史保留两次提交与退回理由，已归档检查无法再登记隐患。切换 manager 确认只读和分站结果。

## 周月统计

`GET /stats?week=2026-W45` 按 ISO 周一至周日统计。`GET /stats?month=2026-11` 按自然月统计。二者互斥，可传 `project`。默认 2026-11，模块根路径同样返回统计。初始 S1 周报示例如下。

```json
{
  "stationId": "S1", "periodType": "week", "period": "2026-W45",
  "startDate": "2026-11-02", "endDate": "2026-11-08",
  "inspectionCount": 1, "hazardCount": 1, "submissionCount": 0,
  "returnCount": 0, "closedCount": 0, "openAtStart": 0, "openAtEnd": 1
}
```

检查次数按实际检查日，发现数按隐患发现日。提交次数（含重提）、退回次数和销号数按服务记录的动作时间分别计入发生期。期末未销号数等于期初未销号数加发现数减销号数。两端日期均包含在内，未结束周期仅反映已录入记录。补录历史发现日会更新对应期间的统计。此处仅汇总检查与隐患，不包含培训和不安全事件。

从仓库根目录运行 `PYTHONPATH=services/api:. python3 -m unittest discover -s modules/safety -v`。
