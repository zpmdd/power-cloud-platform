# 电力云平台 · 其他检查项与月度填报

本机演示中的站点、项目部、检查内容和结果均为虚构样例。每站映射一个固定项目部，多个站点可共享同一项目部。同站同月、同项目部同月都最多一份填报，草稿也计入。此模块管理自定义检查项、月度记录和提交后的复核。原表提交即锁定，退回时只追加说明。复核通过不代表异常已经整改，也不具有正式签署效力。

请求前缀为 `/api/stations/{sid}/checklists`。演示模式用 `X-Demo-Role` 选择角色。运行员 `operator` 在 S1 维护、填报和补充说明，审核员 `reviewer` 在 S1 复核，管理者 `manager` 只读 S1 和 S2。登录模式沿用服务入口限定的角色和可用站点。三种角色都可在各自范围内查看并导出已提交记录。写入用 JSON，成功直接返回对象，错误为 `{"error":"说明"}`。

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
| GET /department?month=2026-11 | 必传一个年月。返回本站的 `stationId,month,projectId,project,occupied`。占用标志只表示该项目部该月已有月检，无其他站点或月检明细 |
| GET /reports | 已保存的整表摘要数组，年月倒序。支持下方历史筛选条件 |
| GET /reports/{id} | 按站内记录编号查询详情，含各项的历史名称、类别、版本、结果与备注 |
| POST /reports | 首次保存或直接提交，传 `month,templateVersion,action,answers`，返回详情 |
| PUT /reports/{id} | 续填或提交已有草稿，传 `version,action,answers`，返回详情 |

摘要含 `id,stationId,project,month,status,version,templateVersion,total,filled,issues,createdAt,updatedAt,submittedAt`。计数依次为总项数、已填项数、异常数。时间为东八区 ISO 8601，未发生时为 null。详情另含 `items` 数组，每项有 `id,name,version,categoryId,category,categoryVersion,result,note`。未保存时 `status=pending`、`version=0`、`id=null`，读取不会插入记录。

- `action=save` 保存草稿（`draft`），允许部分填报。`action=submit` 逐项验证后提交（`submitted`），提交后只读。
- `answers` 是本次写入的项目数组，每项都传 `id,result,note`。结果为 `ok`（正常）、`issue`（异常）或空串（待填）。备注可为空串，最多 300 字。续填时未传的项目保持原值，同一项目不能重复。服务端校验项目归属并生成快照。
- 首次写入要带预览返回的 `templateVersion`。目录只增、改或停用，类别及项目版本之和作为站内模板版本。若期间有维护，需刷新后重填。首次保存后只按当时的模板填写和读取，不再跟随目录变化。续填带月报本身的 `version`，成功后加一。
- 字段、结果或筛选条件无效返回 400，越权 403，记录不存在或编号不属于当前站点 404，重复月份、版本冲突、空模板和修改已提交记录返回 409。

### 项目部与月份

演示库可在[站点档案](../sites/README.md)创建虚构测试站。共享项目部的测试站和一站共用 `PROJECT-S1`，独立项目部有自己的编号。判断是否重复只用服务端的项目部编号和年月。项目部名称相同不合并，名称不同也不能重复登记同一编号。停用站的既有月检仍占用原月份，恢复后在原站续填。运行员和审核员在启用的测试站沿用各自分工，管理者只读。账号模式沿用已有授权。

页面读完本站月表后单独核对项目部。若模板尚未保存而项目部本月已有记录，页面保留模板并提示不能重复填报。本站已有的草稿可以继续填写。旧服务缺少该接口时仍可按原流程填报。首次保存和直接提交都在同一写事务中重新核对，另一份已先保存时返回 409，刷新后查看本站当前结果。客户端不能指定项目部编号。

启动时按原报告的站点固定归属补齐 `checklists_project_months`，含已停用测试站。项目部编号和月份为联合主键，原有站点和月份唯一约束保留。原表、复核、签名和 CSV 不增加字段。同一项目部同月已有多份记录，或登记与原件不一致时，停止启动并提示核对，不自动选择或改写原件。保存时先登记再写报告，由原生连接在提交前双向核对。备份和恢复须同时包含登记与报告。

## 月检复核

可从一站 2026 年 10 月那份有一项异常的已提交记录开始。填报状态保持 `submitted`。月表、按编号查得的详情、提交回执和历史摘要另带 `review`，内含复核版本 `version`、阶段 `status`、原表摘要 `sourceDigest`。草稿、未填模板和旧服务没有该字段。原表与既有复核依据不一致时该字段为 null，请核对完整备份和原件。

用 `GET /reports/{id}/review` 读这份原表的复核记录，初始为待复核 `pending`、版本 0。每次操作向同一路径 POST 一次，复核版本加一。审核员也可直接复核通过。

| 操作前 | 操作人 | action | note | 操作后 |
| --- | --- | --- | --- | --- |
| 待复核 | 审核员 | `return` | 退回原因必填 | 待补充 `returned` |
| 待补充 | 运行员 | `supplement` | 补充说明必填 | 待复核 `pending` |
| 待复核 | 审核员 | `confirm` | 可传空字符串 | 已复核 `confirmed`，结束 |

写入时只传以下六个字段。

- `action` 和 `note` 按上表填写。意见限 500 字，保留换行，去除首尾空白。
- `reportVersion` 和 `sourceDigest` 取自复核记录，对应原表版本和完整原表的 SHA-256 摘要。摘要覆盖原始项目和结果，独立于导出筛选快照。
- `version` 是刚读取的复核版本。即使再次回到待复核，也要使用新版本。
- `requestId` 为本次操作单独生成的 32 位小写十六进制编号。响应中断后先按报告编号重读，逐轮核对请求号、动作、版本和意见。完全相同的操作再次送达只返回最新记录。改动内容、沿用旧版本执行新操作或尝试继续处理已复核记录会返回 409。

读写返回同一结构，含 `stationId,reportId,project,month,reportVersion,sourceDigest,version,status,history`。历史按复核版本递增，每条含 `requestId,version,role,action,note,status,at`，状态为当轮处理后的阶段。以退回、补充、通过为例，最后的复核版本为 3，填报版本、原有异常、完成情况、提交时间和原始导出内容都不变。

## 回查、汇总与导出（本地演示规则）

从类别或检查项目进入历史，按编号追溯。名称、所属类别、版本和填写结果取自对应月份保存的快照。改名、停用或转类不回写旧表。这里的统计仅覆盖自定义月度检查，不计入安全生产检查或隐患治理报表。

| 请求 | 范围与结果 |
| --- | --- |
| GET /history | 返回 `stationId,options,reports,summary,snapshot`。列表含草稿，汇总仅计已提交记录 |
| GET /export | 按相同筛选导出已提交的匹配项目，每个项目每月一行。可传 `snapshot` 核对查询版本。没有可导出数据返回 404 |
| GET /reports/{id}/export | 按站内记录编号导出该月全部提交项目，不传筛选参数。草稿返回 409 |

列表、历史和筛选导出都支持组合 `project`（项目部全名）、`month=YYYY-MM` 或 `year=YYYY`、`status=draft|submitted`、`categoryId`、`itemId`、`q`。关键词 `q` 最多 120 字，按当月保存的项目名或类别名做不区分大小写的子串查询，备注和当前目录不参与匹配。项目、类别及关键词须命中同一条历史明细。省略筛选表示不限，筛选导出始终排除草稿，显式要求导出草稿返回 409。

整年检索是按月检索的补充。`GET /reports`、`GET /history`、`GET /export` 接受四位所属年 `year`（1000 至 9999），只按原表 `month` 的 1 至 12 月取数。创建、提交和复核时间不影响所属年。与 `month` 同传返回 400，清空时省略两者即可查询全部年月。填报模板与单表查询仍按原接口。

例如 `GET /history?year=2026` 仅在本次响应顶层回显 `"year":"2026"`，选项、列表及已提交分类汇总取自该年度。将相同筛选与返回的 `snapshot` 传给 `GET /export` 即可按查询版本下载。年度导出文件名含所属年，明细保留所属年月。未传 `year` 时沿用原响应、文件名和快照口径。

- 可在 `/reports`、`/history` 和 `/export` 加入 `reviewStatus=pending|returned|confirmed`，分别筛选待复核、待补充、已复核。该条件与填报状态、月份、类别、项目等同时生效。只有已提交且可核实复核摘要的原表会命中。草稿没有复核阶段。历史记录返回的 `options.reviewStatuses` 列出支持的阶段，旧服务缺此字段时后台保留原查询方式。
- 使用 `categoryId`、`itemId`、`q` 中任一条件时，`/history` 的每份记录增返 `matchingItems`，字段与详情的 `items` 相同，只含当月符合条件的项目。按项目编号可对照各月原名、所属类别、版本、结果和备注。按当月名称查询则仅保留曾用该名称的记录。未使用这三项条件时仍只返回摘要与匹配计数。
- `options.projects`、`options.categories[{id,names}]`、`options.items[{id,names,categoryIds}]` 来自本站已保存快照。名称按最近出现的月份倒序去重。项目按历史所属类别联动。`options.months` 是除年月外其余条件匹配的月份。
- `reports` 在原摘要上增加 `matched`，表示该月命中项目的统计。`summary` 含匹配的已提交表数 `reportCount` 和分类明细 `categories`。分类按快照的 `categoryId,category` 分组，分类下 `reports[{id,month}]` 可直接打开原表。同一月表出现于多个类别时，整表数只计一次。
- 三处统计共用 `total,filled,ok,issues,unfilled,completionRate`，分别为应填、已填、正常、异常、未填和完成率（百分数，保留至多两位小数）。正常与异常均算已填。无应填项时完成率为 null。完整填报才能提交，因此正常流程下已提交表的完成率为 100%，异常数另列。
- CSV 使用带 BOM 的 UTF-8，含虚构样例标记、项目部、年月、提交时间、各层版本、类别和项目编号及名称、结果和备注。引号、逗号和换行按 CSV 编码，易被当作公式的前缀加单引号保护，原记录不变。

### 核对已提交汇总的下载版本

`/history` 的 `snapshot` 是 64 位小写十六进制摘要。下载时保留原站点和全部筛选条件，在 `/export` 的查询串中追加一次 `snapshot`。省略该参数沿用旧行为，按下载时的数据生成文件。单张已提交表按编号下载，仍不接受查询参数。

- 摘要覆盖站点、规范化筛选条件、命中的已提交月表编号、项目部、年月、提交时间、填报与模板版本，以及匹配项目的类别和项目编号、名称、版本、结果与原始备注。条件去首尾空白，关键词忽略大小写。显式选择已提交与未指定状态属于不同的查询条件。
- 保存草稿、改动现行目录、其他月份或其他类别出现未命中的记录，均不影响原下载。新增提交命中原条件时，须重新查询。校验与生成 CSV 使用同一次读取的记录。
- 只有按复核阶段筛选时才校验匹配月报的复核版本。待复核月报被退回、补充后即使再次待复核，原筛选下载也会返回 409。未按复核阶段筛选的下载和单张原表仍按原填报结果核验。CSV 只保留既有填报列，不导出复核意见。
- 摘要为空、格式错误或重复传入返回 400。站点、条件或匹配记录与摘要不符返回 409，刷新核对后再点击导出。站点权限仍先行校验，越权返回 403。

初始 S1 请求 `GET /history?categoryId=S1-CKC1&month=2026-10&status=submitted`，应有 1 份、2 项、正常 1 项和异常 1 项。将同一查询串用于 `GET /export` 并附加返回的 `snapshot`，应有 2 行明细。取记录编号查询 `GET /reports/{id}/export` 应有整表 3 行。改名或停用后重复查询，原表和导出内容应相同。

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

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。
