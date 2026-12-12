# 电力云平台 · 其他检查项与月度填报

本机演示中的站点、项目部、检查内容和结果均为虚构样例。每站映射一个项目部，同站同月最多一份填报。此模块只管理自定义项目和月度记录，独立于安全生产检查、隐患治理和巡检任务。提交后锁定，不包含正式审核、删除或组织授权流程。

请求前缀为 `/api/stations/{sid}/checklists`。用 `X-Demo-Role` 选择演示角色。运行员 `operator` 在 S1 维护和填报，`reviewer` 只读 S1，`manager` 只读 S1 和 S2。服务入口管理事务和站点范围。写入用 JSON，成功直接返回对象，错误为 `{"error":"说明"}`。

## 维护类别和项目

| 请求 | 参数和返回 |
| --- | --- |
| GET /categories | 类别数组，每项有 `id,stationId,name,enabled,version,itemCount`，数量包含停用项目 |
| POST /categories | `{"name":"资料核对","enabled":true}`，返回新类别 |
| PUT /categories/{id} | `{"name":"资料核对","enabled":false,"version":1}`，返回更新后的类别 |
| GET /items | 检查项数组，可传 `q`（项目或类别名称子串）、`categoryId`、`enabled=true/false`（实际是否可用） |
| POST /items | `{"categoryId":"S1-CKC1","name":"目录页码连续","enabled":true}`，返回新项目 |
| PUT /items/{id} | 同新增，另传该项目的整数 `version`，返回更新后的项目 |

项目包含 `id,stationId,name,enabled,version,categoryId,category,categoryEnabled,categoryVersion,available`。`category` 为类别名。项目和所属类别均启用时 `available` 才为真。停用类别保留各项目原开关，重新启用后生效。名称去除首尾空白，类别限 40 字、站内唯一，项目限 120 字、类别内唯一。每次更新对应版本加一。

## 按月填报

| 请求 | 说明 |
| --- | --- |
| GET /form?month=2026-11 | 读取该月详情，无记录则返回可填模板。模块根路径同此接口。默认 2026-11 |
| GET /reports | 已保存的记录摘要数组，年月倒序。可组合 `month=YYYY-MM` 和 `status=draft` 或 `status=submitted` |
| GET /reports/{id} | 按站内记录编号查询详情，含各项的历史名称、类别、版本、结果与备注 |
| POST /reports | 首次保存或直接提交，传 `month,templateVersion,action,answers`，返回详情 |
| PUT /reports/{id} | 续填或提交已有草稿，传 `version,action,answers`，返回详情 |

摘要含 `id,stationId,project,month,status,version,templateVersion,total,filled,issues,createdAt,updatedAt,submittedAt`。计数依次为总项数、已填项数、异常数。时间为东八区 ISO 8601，未发生时为 null。详情另含 `items` 数组，每项有 `id,name,version,categoryId,category,categoryVersion,result,note`。未保存时 `status=pending`、`version=0`、`id=null`，读取不会插入记录。

- `action=save` 保存草稿（`draft`），允许部分填报。`action=submit` 逐项验证后提交（`submitted`），提交后只读。
- `answers` 是本次写入的项目数组，每项都传 `id,result,note`。结果为 `ok`（正常）、`issue`（异常）或空串（待填）。备注可为空串，最多 300 字。续填时未传的项目保持原值，同一项目不能重复。服务端校验项目归属并生成快照。
- 首次写入要带预览返回的 `templateVersion`。目录只增、改或停用，类别及项目版本之和作为站内模板版本。若期间有维护，需刷新后重填。首次保存后只按当时的模板填写和读取，不再跟随目录变化。续填带月报本身的 `version`，成功后加一。
- 字段、结果或筛选条件无效返回 400，越权 403，记录不存在或编号不属于当前站点 404，重复月份、版本冲突、空模板和修改已提交记录返回 409。

## 虚构样例验收

1. 初始 S1 用 `GET /form?month=2026-11` 可见 3 项，另有 1 个停用项目。用 `GET /reports?status=submitted` 可见 2026-10 已交记录。
2. 向 `POST /reports` 发送下方内容。若目录已调整，请使用实际预览版本和项目编号。应返回草稿、版本 1 和已填 1 项，重复新建同月返回 409。

```json
{"month":"2026-11","templateVersion":6,"action":"save","answers":[
  {"id":"S1-CKI1","result":"ok","note":""}
]}
```

3. 将 `S1-CKI1` 通过 `PUT /items/S1-CKI1` 改名、停用。确认 12 月新表排除该项目，11 月草稿和 10 月详情均保留原名称。
4. 用草稿返回的编号向 `PUT /reports/{id}` 发送下方内容。预期已提交、版本 2、已填 3 项、异常 1 项。核对列表、详情和跨站只读限制。

```json
{"version":1,"action":"submit","answers":[
  {"id":"S1-CKI2","result":"issue","note":"缺一页索引（虚构）"},
  {"id":"S1-CKI3","result":"ok","note":""}
]}
```

从仓库根目录运行 `PYTHONPATH=services/api:. python3 -m unittest discover -s modules/checklists -v`。
