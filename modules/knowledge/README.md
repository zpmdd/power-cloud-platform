# 电力云平台 · 故障知识与共享

本地演示使用虚构站点、设备和案例。知识中心只显示本站已共享案例。共享管理列出本站归档缺陷和独立虚构案例，未共享的条目可在此查阅。发布与取消都只改变本站的可见性，保留原工单与处理结果。

## 数据与权限

- 主服务将 `knowledge` 注册到 `modules.REGISTRY`，同时加载 `defects`。主服务提供原生连接并控制事务。模块提供 `initialize(db)` 和 `handle(db, method, sid, tail, query, role, body)`。
- 只读查询 `defects` 的本站分类。工单须同时满足 `defects_records` 已归档、`defects_history` 存在同站同编号同版本的归档事件。类别维护由缺陷模块负责，停用类别仍可查阅其历史案例。
- `knowledge_examples` 独立保存初始虚构案例，S1 三条、S2 两条，初始均已共享。它们不进入工单统计。`knowledge_shares` 以站点和案例编号为联合主键，保留共享状态、共享版本及最近变更时间。新操作同步写入 `knowledge_share_history`。重复初始化保留取消状态，不补造历史操作记录。
- 运行员 `operator` 可在 S1 查询、预览、共享及取消。审核员 `reviewer` 只读 S1，管理者 `manager` 可分站查询 S1、S2，只读。演示模式用 `X-Demo-Role`，本机登录模式由主服务校验身份并进一步限制授权站点。站点只取自请求路径，禁止跨站共享。

## 接口

下列相对路径以 `/api/stations/{sid}/knowledge` 为根。成功直接返回 JSON。

| 方法 | 相对路径 | 结果 |
| --- | --- | --- |
| GET | `/categories` | 保留可报缺类别数组，支持 `deviceId`、`deviceType`、类别名 `keyword` |
| GET | `/categories/manage` | 本站类别全表，含停用项及版本，另支持 `enabled=true` 或 `enabled=false`。旧缺陷服务仅返回可报缺类别 |
| GET | 根路径 | 已共享案例数组 |
| GET | `/{id}` | 已共享案例详情，取消后返回 404 |
| GET | `/shares` | 本站共享管理数组，额外支持共享状态 `shared=true` 或 `shared=false` 及发现日期 `discoveredFrom`、`discoveredTo` |
| GET | `/shares/{id}` | 共享管理详情，含未共享记录 |
| GET | `/shares/{id}/history` | 共享与撤销历史，按共享版本倒序。无操作记录时返回空数组 |
| GET | `/shares/{id}/notes` | 本站运行员读取当前共享说明及历次修订 |
| POST | `/shares/{id}/notes` | 本站运行员确认后追加一条说明，返回已回读的说明及修订 |
| POST | `/shares/preview` | 只校验，返回目标状态和按请求顺序排列的最新案例，数据库不变 |
| POST | `/shares` | 单条或批量变更，返回最新共享版本 |

两种案例列表按实际归档时刻倒序排列，时区换算后相同时按编号升序，时间或时区不明的排在最后。均支持 `deviceType`、`categoryId`、`location`（站内位置精确匹配）、`month`（东八区报缺月份，格式 `YYYY-MM`，默认不限月）和 `keyword`。关键词按字面匹配设备名、设备类型、原类别名、位置、故障描述或处理结果。各条件取交集。后台在本站已授权的查询结果中列出位置选项，可单独查看未登记位置的记录。中文参数请用 URL 编码，无需筛选时省略参数。详情和写入不接收查询参数。

### 共享管理侧说明

共享管理的工具栏“修改”取本页唯一勾选的案例，行尾“修改”只取所在行。两者打开同一窗口。可选本站独立虚构案例或当前版本有归档记录的缺陷，未归档工单仅供查阅。修订只写入 `knowledge_note_revisions`，不改变原单、案例正文、共享状态、共享版本或共享历史。说明不出现在知识中心、共享预览或导出中。

打开窗口先读取 `/shares/{id}/notes`。首次返回 `noteVersion=0`、`note=null` 和空数组 `revisions`。提交时带回同站同案例的来源、来源版本、共享版本 `version`、共享状态、当前类别版本及说明版本。站点以路径为准，请求体中的站点和编号仅作比对。独立案例的 `sourceVersion` 为 `null`。说明和原因各为最多 1000 字符的非空文本，去除首尾空白，说明须有变化。

以下为虚构独立案例的首次提交示意，版本及状态须取自当次读取。

```json
{"stationId":"S1","id":"example-S1-D1","source":"example","sourceVersion":null,"version":1,"shared":true,"categoryVersion":1,"noteVersion":0,"note":"虚构示例，仅供本站资料核对","reason":"首次补充说明","confirmed":true}
```

说明按本站、案例编号、来源种类及来源版本单独编号。版本不符返回 409。成功响应的 `revisions` 按说明版本倒序，逐条含 `noteVersion`、当时的 `shareVersion` 和 `categoryVersion`、`previousNote`、`note`、`reason`、`role` 与 `changedAt`。原文取前一版留存的说明，首版原文为 `null`。管理详情可展开修订记录。若保存结果未核实，先保留输入，重新查阅当前说明和修订记录，页面不会自动重发。

### 发现日期与报缺月份

共享管理可按发现日期查询。报缺月份按东八区划分，与缺陷单和逐日核对表相同。发现日期也采用东八区。带时区的历史记录先换算到东八区，再取日期。日期无效或未标明时区时不匹配对应筛选，取消筛选后仍可查原单。起始日 `discoveredFrom`、结束日 `discoveredTo` 使用东八区自然日 `YYYY-MM-DD`，可只传一端，含首尾。空值、重复参数、无效日期或起始日晚于结束日均返回 400。

| 时间 | 来源与用途 |
| --- | --- |
| `discoveredAt` | 缺陷首次报缺事件登记的发现时刻，按同站、同编号、版本 1 读取 `defects_event_times.observedAt`。缺失时返回 `null`，不使用恢复、报缺或归档时间填补 |
| `recoveredAt` | 当前归档前一版提交登记的恢复时刻。只取同站、同编号、版本为 `sourceVersion - 1` 的 `submit` 事件，状态须为 `submitted` |
| `recoverySeconds` | 从发现到本次记录恢复的整秒数，与原单采用相同的时区和历时算法。缺失、无效、未标明时区或先后倒置时为 `null`，同一时刻为 `0` |
| `reportedAt` | 报缺登记时间，决定 `month` 是否命中，也是消缺流程耗时的起点 |
| `archivedAt` | 当前版本审核归档时间，用于排序和计算消缺流程耗时 |

例如虚构缺陷于 11 月 30 日 23 时发现，12 月 1 日报缺、12 月 2 日归档。`GET /shares?discoveredFrom=2026-11-30&discoveredTo=2026-11-30&month=2026-12` 可查到该记录。仅按 12 月发现日期查询则不命中。没有发现时间的历史工单及独立虚构案例显示“未知”，指定任一发现日期条件时排除，清除日期后仍可按原条件查询。知识中心列表保持原有查询项。

### 发现至记录恢复与报缺至归档

知识中心和共享管理的列表、详情及共享预览的 `items` 都返回 `recoveredAt` 和 `recoverySeconds`。时间保留原单记录的文本。缺少发现时间时仍可返回已登记的恢复时刻，历时为 `null`。退回后只看最终提交，重提未填恢复时刻、缺少对应提交、缺少事件时间表或案例为独立虚构样例时，两项都为 `null`。

例如虚构工单 08:05 发现、08:44 报缺、08:45 记录恢复、08:45:30 归档，`recoverySeconds` 为 2400，`elapsedSeconds` 为 90。当前类别时限只与后者比较。两类时长均不能用来推定设备停机、损失或正式考核结果。

知识与共享接口不返回原单附图、图片编号或下载地址。共享操作不改变原工单及其权限。原单及附图须经[缺陷接口](../defects/README.md)独立核验本站权限。

### 类别和案例示例

`GET /api/stations/S1/knowledge/categories?deviceId=S1-D1&keyword=通信` 的虚构响应如下。时限单位为小时。

```json
[{"id":"INV-COMM","deviceType":"逆变器","name":"通信中断","limitHours":4,"enabled":true}]
```

`GET /api/stations/S1/knowledge?deviceType=逆变器&categoryId=INV-COMM` 在新库中返回以下虚构案例。详情直接返回同样的单个对象。

```json
[
  {
    "stationId": "S1",
    "id": "example-S1-D1",
    "source": "example",
    "sourceVersion": null,
    "deviceId": "S1-D1",
    "deviceType": "逆变器",
    "deviceName": "逆变器 01",
    "categoryId": "INV-COMM",
    "categoryName": "通信中断",
    "currentCategoryName": "通信中断",
    "categoryVersion": 1,
    "categoryEnabled": true,
    "limitHours": 4,
    "limitStatus": "within",
    "location": "方阵一区",
    "description": "虚构样例 · 监测曲线出现空段，通信状态短时中断。",
    "result": "补录缺失数据后，连续两个采集周期数据完整。",
    "discoveredAt": null,
    "recoveredAt": null,
    "recoverySeconds": null,
    "reportedAt": "2026-11-06T08:15:00+08:00",
    "archivedAt": "2026-11-06T09:40:00+08:00",
    "elapsedSeconds": 5100,
    "shared": true,
    "version": 1,
    "changedAt": "2026-11-06T09:40:00+08:00"
  }
]
```

`source` 取 `example`（独立虚构案例，`sourceVersion=null`）或 `defect`（归档工单，`id` 沿用缺陷编号，`sourceVersion` 取归档版号）。未共享过的工单初始 `shared=false`、`version=0`、`changedAt=null`。已记录来源版本的共享不会自动发布另一版本。

消缺流程耗时 `elapsedSeconds` 是报缺到归档的整秒数，含审核时间。无起止时间、时间无效、缺少时区或时序倒置时为 `null`，零秒保留。`categoryName` 保留原名称，`currentCategoryName`、`categoryVersion`、`categoryEnabled` 与 `limitHours` 按本站当前类别编号和设备类型读取。任一比较值缺失时 `limitStatus=null`，超过当前时限为 `over`，其余为 `within`，含刚好达到时限。该比较仅供本地演示参考，不倒推历史考核。

### 变更示例

运行员向 `POST /api/stations/S1/knowledge/shares/preview` 发送 JSON，`shared` 为目标布尔值。`items` 含 1 至 100 个不重复的编号及整数共享版本，均从 `/shares` 取值。预览返回 `{stationId,shared,note,items}`，其中 `items` 为案例对象数组。确认时向 `POST /api/stations/S1/knowledge/shares` 提交预览中的引用字段，服务端重新校验。可选 `note` 最多 1000 字符，后台用于填写取消原因。旧请求只传 `id` 和 `version` 仍有效，未提供的来源和类别版本只按提交时的当前数据核验。

后台切换筛选条件或翻页时清空勾选和旧预览，仅提交本页选中的可操作案例。预览和确认请求体均可带同一个 `filters` 对象，字段和字符串取值沿用共享管理列表查询项，例如 `{"discoveredTo":"2026-11-30","month":"2026-12","shared":"false"}`。其中 `location:""` 表示本页只看未登记位置，省略表示不限位置。服务端在预览和写入前分别校验，本站条目若不在筛选结果内，整批返回 409。旧请求省略 `filters` 时按原规则校验站点、权限和版本。

例如下列虚构请求可用于取消预览和确认。

```json
{"shared":false,"items":[{"id":"example-S1-D1","version":1,"sourceVersion":null,"categoryVersion":1}],"note":"虚构样例复核"}
```

确认后 `GET /shares/example-S1-D1/history` 可查 `version`、`sourceVersion`、`action`（`share` 或 `withdraw`）、`changedAt`、`role` 和 `note`。记录由服务端写入，读写和预览失败均不新增记录。

以下示例从新库独立执行，先取消两条虚构案例的共享。

```json
{"shared":false,"items":[{"id":"example-S1-D1","version":1},{"id":"example-S1-D5","version":1}]}
```

再批量发布，使用上次响应返回的版本。单条发布或取消时只传一个数组元素。

```json
{"shared":true,"items":[{"id":"example-S1-D1","version":2},{"id":"example-S1-D5","version":2}]}
```

第二次操作的响应示例如下，时间由服务生成。

```json
{"stationId":"S1","shared":true,"changedAt":"2026-12-02T09:00:00+08:00","items":[{"id":"example-S1-D1","version":3},{"id":"example-S1-D5","version":3}]}
```

失败返回 `{"error":"说明"}`。格式、重复编号或额外字段错误返回 400，角色或站点越权返回 403，本站无对应对象返回 404。未归档、旧版本或目标与现状一致返回 409。整批失败时没有部分生效的条目，请刷新管理列表后重新选择。

## 验证

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

1. 在全新演示库查 `/categories` 和知识中心，核对上述虚构案例。按示例取消两条，确认 `/shares?shared=false` 可见且知识详情均为 404。批量重新共享，两条恢复。重复发送旧版本应返回 409。
2. 依照[缺陷消缺说明](../defects/README.md)在 S1 报缺、提交、审核归档。归档前不能共享，归档后只在共享管理出现。用 `/shares` 返回的编号和版本单条共享，按设备类型及类别查知识中心，核对位置、描述和处理结果。
3. 混入 `example-S2-D2` 取消 S1 案例应返回 404，复查原状态不变。以管理者分站查询，确认 S2 仍为初始条目。审核员或管理者写入应返回 403。
4. 在 S1 取消一条共享并重启同库服务，知识中心仍不可见，管理侧保留版本及变更时间。核对缺陷详情、时间线和统计未被共享操作修改。
5. 归档月末发现、次月发现和未登记发现时间的虚构工单。全选本页后将起止日同时设为月末，核对已选数清零。重新选择、预览、确认后清除日期，核对只共享了月末发现的工单。再按报缺月和未登记位置交叉查询。
6. 初次提交填写恢复时刻，退回后分别留空、填发现原时刻或填跨日时刻再提交并归档。对照同站同版原单核对管理列表、详情、共享预览及发布后的知识列表和详情。取消再发布，核对恢复历时仍分别为未知、零秒和本次提交的实际差值。
