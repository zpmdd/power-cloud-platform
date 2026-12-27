# 电力云平台 · 缺陷消缺

本机演示使用虚构站点、设备、类别、时限和缺陷记录。设备取自同站的 `GET /api/stations/{sid}/devices`。报缺保留当时的设备名称和类型，消缺归档不会改变设备清单中的告警状态。初次建库为每台虚构告警设备生成一条待消缺记录，重复初始化保留进度。

在[航巡影像](../imagery/README.md)中，审核员复核通过运行员提交的异常比对时会自动登记一张带「虚构航巡」前缀的缺陷。工单位置含对应影像单号和图内标记，首次事件角色为审核员。该单进入正常消缺、统计和导出流程。直接手工报缺仍限运行员。

## 前端接口

以下路径以 `/api/stations/{sid}/defects` 为根。演示模式通过请求头 `X-Demo-Role` 模拟角色，账号模式沿用服务登录后的身份与授权站点。运行员 `operator` 和审核员 `reviewer` 仅访问 S1，管理人员 `manager` 只读 S1、S2。账号模式还需满足该身份的站点限制。写请求发送 JSON，成功直接返回对象或数组。

| 方法 | 相对路径 | 成功结果 |
| --- | --- | --- |
| GET | `/categories` | 可报缺类别数组，可按 `deviceId`、`deviceType`、类别名 `keyword` 筛选。加 `includeVersion=1` 时每项另含 `version` |
| GET | `/categories/manage` | 全部类别，含停用项，支持上述条件和 `enabled=true` 或 `enabled=false` |
| POST | `/categories` | 运行员新增类别，返回当前类别 |
| PUT | `/categories/{id}` | 运行员修改名称、时限或启用状态，返回新版本 |
| GET | `/categories/{id}/history` | 该类别各版本的完整快照，按版本升序 |
| GET | 根路径 | 缺陷数组，后报的排在前面，省略 `history` |
| GET | `/{id}` | 单条缺陷，含 `history` |
| GET | `/{id}/history` | 时间线数组，按版本升序 |
| GET | `/{id}/photos/{photoId}` | 读取本站该工单某次进展或提交的原图，不接受查询参数 |
| GET | `/stats` | 当前筛选范围内的条数和分组统计 |
| GET | `/stats/report` | 同一次读取的列表、统计、本站完整分类和导出快照 |
| GET | `/stats/export` | 同一筛选范围的统计和明细 CSV，可选 `snapshot` 核对查询版本 |
| POST | 根路径 | 运行员报缺，返回含时间线的详情 |
| POST | `/{id}/actions` | 订正原单、记录开始处理、进展、提交结果、退回或归档，返回含时间线的最新详情 |

列表、统计、同版查询和导出共用可选参数 `deviceId`、`deviceType`、`categoryId`、`level`、`status`、`keyword`、`description`、`shutdown`、`elapsed`、`recovery` 及下表的时间条件，多个条件同时满足才匹配。未选的参数请省略。重复参数返回 400，只有 `description` 可传空值或纯空白，效果与省略相同。

`keyword` 在设备名称、报缺时的类别名称、缺陷描述或位置中查找。`description` 只查原单的当前缺陷描述。两者均去除查询词首尾空白，保留中间空白，按字面匹配连续文本，英文字母不区分大小写，`%` 和 `_` 也按原字符查找。例如 `?status=submitted&keyword=东区&description=闪断` 可查位置含“东区”、描述含“闪断”的待审单。仅位置含“闪断”的工单不会因该位置命中描述条件。中文和特殊字符请按 URL 编码。

### 按报缺日期和发现日期查询

两组日期均取东八区自然日，格式为 `YYYY-MM-DD`，可以只传一端，含首尾当日。报缺条件取工单登记时间 `reportedAt`，发现条件取首次报缺时填写的 `discoveredAt`。每组单独校验，两组同时使用时取交集。

| 查询条件 | 范围 |
| --- | --- |
| 不传时间参数 | 所有登记日期，包括发现时间未知的工单 |
| `month=2026-11` | 指定报缺月，格式 `YYYY-MM` |
| `startDate=2026-11-30` | 从指定报缺日开始，含当天 |
| `endDate=2026-12-01` | 截止到指定报缺日，含当天 |
| `startDate=2026-11-30&endDate=2026-12-01` | 含首尾两天，支持同日、跨月、跨年 |
| `discoveredFrom=2026-11-30` | 11 月 30 日及以后发现 |
| `discoveredTo=2026-11-30` | 11 月 30 日及以前发现 |
| `discoveredFrom=2026-11-30&discoveredTo=2026-11-30&month=2026-12` | 11 月 30 日发现且在 12 月报缺 |

传入任一发现日期时，未记录发现时间的工单不参与列表、统计或导出。登记、恢复、归档时间均不补作发现时间。省略两个发现日期后，旧工单仍可按原条件查询。日期无效、同组开始日晚于结束日，或报缺月 `month` 与 `startDate`、`endDate` 中任何一项同传，均返回 400。

例如，虚构工单于 11 月 30 日发现，12 月 1 日登记，12 月 2 日归档。列表、统计和导出使用 `?startDate=2026-12-01&endDate=2026-12-01&discoveredTo=2026-11-30` 均能命中。知识共享管理按相同发现日可查到这张归档单。退回后再次提交只影响本次恢复记录，首次发现时间保持不变。

### 历史工单的时区

服务按 `+08:00` 登记时间。若历史时刻带有 `Z` 或 `±HH:MM` 偏移，查询时先换算到东八区，再确定月份和日期。例如虚构报缺时间 `2026-11-30T16:00:00Z` 归入 12 月 1 日，CSV 显示 `2026-12-01T00:00:00+08:00`。报缺、发现、开始处理、记录恢复及归档五个时间列都按此规则显示。

历史时间缺失、日期无效（如 2 月 30 日）、小时为 24 或未标明时区时，不将它顺延到其他日期，也不推定时区。该时间不匹配对应的月份或日期条件，CSV 对应时间格留空，依赖该时刻的历时为未知。未限定该日期时仍可查看工单。查询与导出不改写原库，列表、详情和时间线的 JSON 保留原时间文本。

恢复时间按东八区整秒填写。发现记录含小数秒时，最早可以填写下一整秒。比较先后、计算整秒历时和核对提交回执时保留旧记录的微秒精度。已有发现时间但日期或时区无效时，先核对原始记录，也可以留空恢复时间继续提交。

### 维护站内分类

1. 用 `GET /categories/manage` 查看全部类别。用 `POST /categories` 发送 `{"deviceType":"逆变器","name":"虚构采集延迟","limitHours":6}`。响应示例为 `{"id":"example","deviceType":"逆变器","name":"虚构采集延迟","limitHours":6,"enabled":true,"version":1}`。后续用服务实际返回的 ID。
2. 选用新类别报缺一次。用 `PUT /categories/{id}` 发送 `{"name":"虚构采集异常","limitHours":8,"enabled":false,"version":1,"reason":"虚构类别合并"}`，返回同一 ID 的第 2 版。此时 `GET /categories` 中不应出现该类别，再用它报缺返回 409。已报工单仍显示原类别名，可正常提交、退回及归档。
3. 以版本 2 再次修改，设置 `enabled=true` 并填写原因。随后新工单使用新名称。用 `GET /categories/{id}/history` 查看三个快照。每条含管理列表的六个字段，另有动作 `action`、原因 `reason`、角色 `role` 和时间 `at`。初始虚构类别为 `seed`、`system`，新增和调整分别是 `create`、`update`，角色为 `operator`。

新增与修改请求的示例字段均为必填。设备类型来自本站设备，创建后不可更换。类别名去首尾空白后为 1 至 80 字符，同站同类型下不区分大小写，停用项也占用名称。消缺时限为 1 至 8760 的整数小时。启用状态须为布尔值。变更原因去首尾空白后为 1 至 1000 字符。无实际变更返回 400，重名或版本过期返回 409。查询历史工单请按稳定的 `categoryId` 筛选。

### 核对报缺时选中的类别

例如，在虚构站点读取 `GET /categories?deviceId=S1-D1&includeVersion=1`。若选中项为 `{"id":"INV-COMM","deviceType":"逆变器","name":"通信中断","limitHours":4,"version":1}`，报缺时向根路径提交 `{"deviceId":"S1-D1","categoryId":"INV-COMM","categoryVersion":1,"description":"虚构样例 · 通信告警"}`。请用选中时返回的版本。普通候选只列启用项，`includeVersion` 只接受单个 `1`，类别管理和知识库查询均不接受该参数。

`categoryVersion` 是可选的类别版本，与工单处理版本相互独立。显式提交时须为正整数，传入 `null`、布尔值、字符串等均返回 400。若同一类别改名、只改时限或停用后按原名恢复，提交旧版返回 409「缺陷类别已变更，请重新选择」。仍停用时返回 409「该缺陷类别已停用，请重新选择」。两种冲突都不会建单。请保留其他填写内容，刷新候选并重新选择，勿自动改用新版或去掉版本重试。

省略 `includeVersion` 时仍返回原四字段。省略 `categoryVersion` 时仍按提交时本站当前启用类别校验并保存名称。版本仅用于提交前核对，既有工单和时限对照规则保持不变。

### 虚构报缺示例

1. 查看 `GET /api/stations/S1/defects/categories?deviceId=S1-D1&keyword=通信`。中文参数用 URL 编码。示例结果为 `[{"id":"INV-COMM","deviceType":"逆变器","name":"通信中断","limitHours":4}]`。时限单位为小时，仅供演示。
2. 以 `operator` 向 `POST /api/stations/S1/defects` 发送以下请求。

```json
{
  "deviceId": "S1-D1",
  "categoryId": "INV-COMM",
  "description": "虚构样例 · 通信告警",
  "location": "模拟设备区",
  "level": "major",
  "shutdown": false,
  "lostKwh": 0
}
```

必填 `deviceId`、`categoryId` 和非空 `description`，类别须与设备类型一致。位置 `location` 默认空字符串。等级 `level` 取 `general`（一般，默认）、`major`（重大）或 `critical`（紧急）。是否停机 `shutdown` 为布尔值，默认 `false`。损失电量 `lostKwh` 为 0 至 1000000000 的整数，单位 kWh。缺省和 `null` 表示未知，0 表示没有损失。描述、位置和操作说明 `note` 各限 1000 字符，保存时去除前后空白。

报缺可另填以下三项，均只登记本单报缺时的信息。模块初始化时创建 `defects_report_details`，按电站和缺陷单号关联。列表、详情及处理回执返回已填字段。未填项和旧单不补值、不返回对应字段。请先升级服务端再使用新字段。

| 选填字段 | 说明 | 虚构示例 |
| --- | --- | --- |
| `discoveredBy` | 发现人，去首尾空白后最多 224 字，不关联账号或岗位 | 虚构发现人甲 |
| `affectedPowerKw` | 影响发电功率，单位 kW，非负数，整数部分最多 12 位，最多 3 位小数。以整瓦保存，0 表示已填零，独立于损失电量 | 1.025 |
| `safetyMeasures` | 安全措施，最多 1000 字，去首尾空白。仅作文字记录，附图仍随处理进展或提交结果登记 | 虚构措施记录甲 |

新建报缺还可用 `reportReviewType` 摘录本机虚构原单的审核类型，例如 `"虚构原单  类型甲"`。无资料时省略。提供时须为单行文本，去除首尾空白后为 1 至 80 字，保留内部空格。该字段仅供展示和在已读待审清单中筛选，无固定选项，与设备类型分开，不参与审核或流转。

模块初始化时创建独立附表 `defects_report_review_types`。仅在新工单写入成功且有摘录时按电站和单号登记，不补写旧单。报缺回执、列表、详情和 `/stats/report` 的 `items` 返回已登记的原文，随明细参与快照核对。未登记时不返回该字段。服务端不增加筛选参数、统计项或导出列。

示例响应中的 ID 和时间由服务生成，后续请求使用实际返回的值。

```json
{
  "id": "eb60695ffe74418289d390ec50a7b553",
  "stationId": "S1",
  "deviceId": "S1-D1",
  "deviceName": "逆变器 01",
  "deviceType": "逆变器",
  "categoryId": "INV-COMM",
  "categoryName": "通信中断",
  "description": "虚构样例 · 通信告警",
  "location": "模拟设备区",
  "level": "major",
  "shutdown": false,
  "lostKwh": 0,
  "discoveredAt": null,
  "reportedAt": "2026-11-17T10:30:00+08:00",
  "startedAt": null,
  "recoveredAt": null,
  "recoverySeconds": null,
  "archivedAt": null,
  "elapsedSeconds": null,
  "status": "reported",
  "result": "",
  "version": 1,
  "history": [
    {
      "version": 1,
      "action": "report",
      "status": "reported",
      "role": "operator",
      "at": "2026-11-17T10:30:00+08:00",
      "discoveredAt": null,
      "note": "虚构样例 · 通信告警"
    }
  ]
}
```

### 处理前订正原单

本站运行员可用工具栏单选一张工单后点“修改”，也可直接点目标行的铅笔。两处都按原单号重新读取详情，核对版本、描述、位置和履历。只开放待消缺且仅有首次普通报缺及此前订正的独立工单。开始处理或登记进展后，即使状态仍是待消缺也不再开放。关联来源单沿用原流程。

运行员在 `GET /stats/report` 加 `includeCorrections=1` 可取得当前结果中的 `correctableIds`。此选项不改变筛选及导出快照。没有清单时不推断可修改的行。向 `POST /{id}/actions` 提交以下虚构示例，版本取自打开时的原单。

```json
{"action":"correct","version":1,"description":"虚构设备间歇告警","location":"虚构位置乙","reason":"补明虚构告警现象与位置"}
```

三项文本各不超过 1000 字，缺陷描述和订正原因必填，位置可用空字符串清除。至少修改描述或位置中的一项。服务在事务内复核站点、单号、版本、来源和履历，保留状态与其他字段，版本加一。版本或阶段已变化时返回 409，刷新后重新核对，页面不会自动重发。

当前内容用于列表与检索。首次报缺及其发现时间不变。`GET /{id}` 的 `history` 与 `GET /{id}/history` 在订正版本返回 `action=correct`、原因 `note`、角色 `role`、服务端时间 `at` 以及 `correction.before`、`correction.after` 两组描述和位置。前后值随事件保存到独立表 `defects_report_corrections`，按站点、工单、事件版本关联。既有历史不回填，处理记录、照片及故障时长依据保持原样。

## 验收步骤

在新演示库按上例报缺，记下返回的 `id`。依次向 `POST /api/stations/S1/defects/{id}/actions` 提交下表请求，每次带上最近一次返回的整数 `version`。

| 角色 | JSON 请求体 | 预期状态 | 新版本 |
| --- | --- | --- | --- |
| operator | `{"action":"submit","note":"通信已恢复","version":1}` | submitted 待审核 | 2 |
| reviewer | `{"action":"return","note":"补充复测结果","version":2}` | returned 已退回 | 3 |
| operator | `{"action":"submit","note":"复测无告警","version":3}` | submitted 待审核 | 4 |
| reviewer | `{"action":"archive","version":4}` | archived 已归档 | 5 |

- 报缺后为 `reported`（待消缺）。`submit` 必填处理结果，`return` 必填退回原因，`archive` 可省略说明。审核员也可在首次提交后直接归档。归档为终态。
- 查详情确认 `result` 始终保留最近一次处理结果。查 `/{id}/history` 应有五项，原处理结果和退回原因仍可追溯。
- 对照根路径和 `/stats`，均带 `?deviceId=S1-D1`。下例假设上述唯一工单在报缺 15 分钟后归档。每条按当前状态计一次，`open` 等于未归档条数。状态、停机及耗时分组包含零值，类别、设备和设备类型只列出有记录的分组。

```json
{
  "stationId": "S1",
  "total": 1,
  "open": 0,
  "byStatus": {"reported": 0, "submitted": 0, "returned": 0, "archived": 1},
  "byCategory": {"INV-COMM": 1},
  "byDeviceType": {"逆变器": 1},
  "byDevice": {"S1-D1": 1},
  "byShutdown": {"true": 0, "false": 1},
  "byElapsed": {"lt1h": 1, "1to24h": 0, "gte24h": 0, "unknown": 0},
  "averageElapsedSeconds": 900,
  "byRecovery": {"lt1h": 0, "1to24h": 0, "gte24h": 0, "unknown": 1},
  "averageRecoverySeconds": null
}
```

### 记录发现、处理进展和恢复时刻

以下为另一个虚构补报示例。原有直接提交方式仍可用。时间传东八区 `YYYY-MM-DDTHH:mm`，可带秒和 `+08:00`，服务统一按带秒的东八区时间返回。选填时间留空时省略字段或传 `null`。只接受有效日期，发现不能晚于登记，恢复不能晚于提交。填有发现时间时，恢复可与发现同秒，不得更早。允许事后登记。未填发现时间也可记录恢复，历时为未知。

运行员在原报缺请求中增加 `"discoveredAt":"2026-11-12T08:15"`。服务另记登记时间 `reportedAt`，不接受客户端代填。按实际返回的 ID 和版本依次调用 `POST /{id}/actions`。

| 角色 | JSON 请求体 | 核对结果 |
| --- | --- | --- |
| operator | `{"action":"start","version":1}` | 服务记录 `startedAt`，状态仍为待消缺 |
| operator | `{"action":"progress","version":2,"note":"核对虚构测点记录"}` | 进展追加至时间线 |
| operator | `{"action":"submit","version":3,"note":"初报","recoveredAt":"2026-11-12T08:45"}` | 待审核，发现至记录恢复为 1800 秒 |
| reviewer | `{"action":"return","version":4,"note":"请复核时间"}` | 已退回，当前恢复时刻及历时清空，初报留在历史中 |
| operator | `{"action":"submit","version":5,"note":"复核更正","recoveredAt":"2026-11-12T09:15"}` | 待审核，修订后历时 3600 秒 |
| reviewer | `{"action":"archive","version":6}` | 保留第二次提交的恢复时刻，另记 `archivedAt` |

运行员在待消缺或已退回时可选用 `start` 和 `progress`，两者均不改变审核状态或处理结果。开始处理每单只记一次，说明可省略。进展可多次记录，说明必填，不依赖开始动作。所有成功动作均追加历史并更新版本。

详情和 `GET /{id}/history` 的 `report` 行保留 `discoveredAt`，各次 `submit` 行各自保留结果 `note`、`recoveredAt` 和 `recoverySeconds`。每次提交单独记录恢复时刻。若上例重报时未填写，即使归档，当前恢复时刻与历时也保持 `null`。开始处理、时间线和审核均不操作设备，停机标志只取报缺时的填报值。

后台缺陷列表、工单详情和设备缺陷详情为待消缺及退回待重提的工单另列“发现至当前（本机估算）”。发现和报缺时间须有效、带时区且先后顺序正确。页面按本机时钟每秒重算，重新显示标签页时立即校准，单据状态以最近一次读取为准。请刷新核对他人处理的进度。退回不沿用上次提交的恢复时刻。待审核和已归档工单停止估算，恢复时刻缺失时历时仍为未知。估算值不保存，不参与时长筛选、平均值或导出，也不表示设备仍在停机。

### 消缺时补报未知损失电量

本机使用虚构工单演练。初次报缺已填损失电量（包括零）时不允许覆盖。仅当原值为空时，运行员可在提交处理结果时选填本轮补报量。手工工单和航巡复核生成的工单使用同一流程。无需补报时省略字段。

以下请求按顺序发送到同一张初报未填的虚构工单 `POST /{id}/actions`。每步使用上一步回执的版本。

| 身份 | 请求体 | 核对结果 |
| --- | --- | --- |
| 运行员 | `{"action":"submit","version":1,"note":"虚构初次复查","proposedLostKwh":0}` | V2 本次提交记录补报零，工单及月报仍未填 |
| 审核员 | `{"action":"return","version":2,"note":"虚构样例，请复查计量记录"}` | V3 退回，原补报保留在 V2 |
| 运行员 | `{"action":"submit","version":3,"note":"虚构再次复查","proposedLostKwh":3}` | V4 本次提交补报 3 kWh |
| 审核员 | `{"action":"archive","version":4,"confirmLostKwh":3}` | V5 的 `confirmedLostKwh` 与工单 `lostKwh` 均为 3 |

- 只接受 0 至 1000000000 的整数 kWh。零为实报，不确定时留空。退回后须重新填写，本轮省略时不沿用上次值。提交和归档分别在历史中保留 `proposedLostKwh` 和 `confirmedLostKwh`，没有补报时不增字段。
- 仅在最后一次提交带补报量时，归档需给同值 `confirmLostKwh`。缺失、错值、初报已有值仍补报，或本轮未补报却传入确认量，均返回 409。字段用错动作、传 null 或超范围返回 400。审核员先核实本轮值，发现有误按原流程退回。
- 归档后刷新本站工单、统计导出及报缺月的[电量核对](../reports/README.md)。采用确认值，保留日报独立来源。报缺日和月度归属不变。旧快照过期时请重新核对。
- `defects_records.lostKwh` 始终保留初报。每次有补报或确认时，同一事务在 `defects_loss_entries` 记处理版本及电量，在 `defects_loss_receipts` 留对应核对记录（来源 `action`）。详情与离线恢复逐笔核对，保留退回前的补报。列表、导出和月报只采用与核对记录相符的归档值。任一侧缺失或不符时拒绝采用，避免将漏记当成留空。
- 升级前备份，用配套版本及事前独立清单核对旧快照。第一次创建核对表时仅登记升级时可见的旧值，标明来源 `upgrade`，无法据此证明升级前的内容。升级后重新封存全量基准。重启不会补齐表内缺行。两份副本中的补报和对应核对记录若同时丢失或同改，仍需独立保管的事前清单。

### 摘录本机虚构历史资料

按 `month=YYYY-MM` 筛选时，统计和统计报表的统计对象都附 `monthQualification`。其中 `month` 为报缺月，`completed` 只计同月有效归档的缺陷，`recorded` 为这些缺陷中有明确合格结果的数量，`qualified` 为明确合格的数量。以东八区划月，退回前的历史摘录不计入本轮。未登记时 `qualified` 为 `null`，已登记且无合格项时为 0。首页只读汇总数，不展示摘录原文。

仅供虚构历史样例回放，无现场或审批效力。在已有的“记录进展”中，运行员可按虚构原件补录两项独立结果，或单独摘录部门标记。请勿填写实际资料。下面的示例向待消缺的虚构工单发送 `POST /{id}/actions`，使用该单的当前版本。

```json
{
  "action": "progress",
  "version": 1,
  "note": "虚构进展记录",
  "historicalResult": {
    "qualified": true,
    "completedLate": null,
    "sourceNote": "虚构历史样例甲第七条"
  }
}
```

- `historicalResult` 整体选填。提供时须填写来源说明（去除首尾空白后非空，原文最多 1000 字符），并分别用布尔值或 `null` 表示是否合格、是否逾期完成。未登记选 `null`。不从进展文字、审核、归档、消缺耗时或类别时限推定任何一项。
- 摘录随进展在同一事务按站点、单号、进展版本写入 `defects_historical_results`。详情的 `history` 与 `GET /{id}/history` 在相应进展步返回原摘录。更正时再次登记完整两项，旧版可回看。未附摘录的进展不改变本轮结果。退回后须重新登记。不改变原办理权限或流转，已归档单仍只读。
- 进展可另附 `"departmentMark": {"value": false, "sourceNote": "虚构原单甲"}`。仅按原单字面摘录，原字段全称、来源与业务含义待确认。来源说明沿用上述要求。明确为是、否时分别传 `true`、`false`，选未登记传 `null`，显示“—”。不传该对象则保留本轮原值。按站点、单号和进展版本写入 `defects_department_marks`，与进展同一事务。仅在原单对应进展的历史中返回。两处详情按最近一次退回后的最新标记展示，旧版可回看。单独摘录标记时不传 `historicalResult`，不覆盖合格、逾期结果，不参与统计、审批或流转。
- `GET /stats/report` 仅对有归档记录且本轮有摘录的单据在 `items[]` 增加可选 `historicalResult`，包含 `version`（进展版本）、`recordedAt`（进展时刻）、`qualified` 和 `completedLate`，不带来源说明。摘要覆盖该对象，带快照的导出以同一口径核对。原列表、`GET /stats` 及明细 CSV 列保持不变。
- 后台统计横表及其 CSV 只在报缺期内、报缺同月且截至结束日（东八区含当日）已完成的工单中逐项统计。各自显示有明确结果的覆盖条数。只有明确结果才计入相应分母，明确为否计入已登记数。演示合格率为明确合格数除以已登记合格结果数。没有明确结果时对应件数与比率留空。

### 为本次进展或提交附图

本机演示仅选用虚构样例图。运行员在 `POST /{id}/actions` 的 `progress` 或 `submit` 请求中可附加 `photos` 数组，原说明、版本和时间要求保持不变。省略或传 `[]` 表示本步无图。报缺、订正、开始、退回和归档请求不能包含此字段。

每步最多 3 张，单张解码后至多 512 KiB。每项只含 `name` 和 `dataUrl`。名称去除首尾空白后须为 1 至 128 个可打印字符，不得含路径分隔符。`dataUrl` 使用 `data:image/png;base64,` 或 `data:image/jpeg;base64,` 前缀和完整图片编码。服务校验格式与内容，不根据文件扩展名判断类型。不接受已有图片编号。任一张不合要求，整步失败，不增加版本或历史记录。

仅附图的时间线条目返回 `photos`，按选择顺序列出 `id`、`name`、`mime` 和字节数 `size`。退回重报后原图仍在原步骤，新步骤须重新选图。详情顶层、列表、统计、导出、知识共享和操作记录均不附图片引用。三种角色在授权站点内可按工单号和图片编号读取原图。成功响应为 PNG 或 JPEG 二进制，站点越权返回 403，本单没有对应图片返回 404。

#### 附图核对与恢复

新进展或提交有图时，工单、历史、原件与一条 `defects_photo_rounds` 校验记录在同一事务中保存。该记录绑定站点、工单、版本和动作，按顺序保存各图的序号、编号、名称、类型、字节数和 SHA-256 摘要。新旧编号均为 32 位小写十六进制。旧图使用 UUIDv4，新图使用 UUIDv8，后者缺少对应校验记录时拒绝通过。校验信息只留在库内。

下载前核对所在步骤的全部原件，归档前核对本单每次进展和提交，包括退回前的原图。可定位的步骤若缺图、顺序错误、内容损坏或与记录不符，返回 409「消缺附图与原记录不符」，归档失败不增加版本。列表和统计不读取附图，时间线只读引用，能看到引用不代表原件已通过核对。

离线恢复时调用 `modules.defects.photos.check_restore(db)`。该函数只读，逐轮核对已登记站点、工单、动作和版本、连续序号、名称、大小及 PNG/JPEG 实际格式，成功返回 `None`，失败抛出 `domain.Problem`（409）。初始化仅增建轮次表，不为旧图补写依据。旧图仍可发现断号、格式损坏等问题，无法据此识别末图丢失后序号仍连续、整轮丢失或有效图替换。新图与同轮校验记录一起丢失时，也无法从可选附图的历史还原原貌。请事前独立保留可信快照和完整清单，按对应版本核对。

### 从统计查明细

保持原查询条件，将所选分组的键作为下表对应的筛选值，同时查询列表和 `/stats`。例如 `?deviceId=S1-D1&status=archived&shutdown=false&elapsed=lt1h` 可核对上例工单。

| 统计字段 | 筛选参数 | 取值 |
| --- | --- | --- |
| `byStatus` | `status` | 当前状态 |
| `byCategory` | `categoryId` | 类别 ID，含已停用类别 |
| `byDeviceType` | `deviceType` | 设备类型名称 |
| `byDevice` | `deviceId` | 本站设备 ID |
| `byShutdown` | `shutdown` | `true` 已停机，`false` 未停机 |
| `byElapsed` | `elapsed` | `lt1h` 不足 1 小时，`1to24h` 1 小时至不足 24 小时，`gte24h` 至少 24 小时，`unknown` 未知 |
| `byRecovery` | `recovery` | 同上四个区间，按发现至记录恢复的历时筛选 |

历史工单的设备类型、设备编号、类别编号或状态为 `NULL`、空串或纯空白时，对应分组用空字符串 `""` 合计缺失条数。这个键仅供统计，CSV 的分组值和名称留空，不可作为筛选值。实际名为“未记录”或“null”的设备类型仍单独计数。列表、详情和同版查询的工单保留原值，`null` 与 `""` 在快照中仍有区别。 非空原名、编号不做合并。带首尾空白的历史值会在查询时丢失空白，因此后台只显示这一组的数量。选中当前目录之外的历史分组时，筛选框保留原值。

`elapsedSeconds` 是报缺至归档的流程用时，含审核及退回重报时间。仅取同站同工单当前归档版本的归档时间 `archivedAt` 与 `reportedAt` 的差，按整秒计。未归档、时间缺失或无效、先后顺序错误时返回 `null`，实际 0 秒保留。不要将流程用时当作停机时长。`elapsed=known` 可查看参与计算平均值的工单。`averageElapsedSeconds` 四舍五入至秒，没有有效样本时为 `null`。

`recoverySeconds` 只计算明确记录的发现至恢复历时。当前待审或已归档的工单若两端时间齐全，则每单按最新提交计一次，含零秒。其余计入 `unknown`。`averageRecoverySeconds` 仅对已知值取平均并四舍五入至秒，无样本为 `null`。用 `?status=archived&recovery=known` 查看归档样本。记录的历时不能用于推断设备是否停机或停机多久。

### 同时查询列表和统计

需要同时展示明细和统计时，请使用 `GET /stats/report`。它与列表共用筛选条件，在一个读事务内查询工单和分类。统计由同一组工单计算，避免相邻两次读取之间工单变化造成明细与统计不一致。

| 字段 | 返回内容 |
| --- | --- |
| `stationId` | 当前授权范围内的请求站点 |
| `items` | 与列表相同的工单数组，含工单版本，不含时间线 |
| `stats` | 与 `/stats` 相同的统计对象，`total` 等于 `items.length` |
| `categories` | 本站完整的当前分类数组，含已停用项及分类版本，不受工单筛选影响 |
| `snapshot` | 64 位小写十六进制字符串，用于导出前核对结果 |
| `supportsDescriptionFilter` | 顶层布尔值 `true` 表示服务支持独立描述条件，未传条件和空集时也返回。旧服务缺少此标记时，客户端应停用该条件 |

空集仍返回完整分类、零条统计和快照。快照由站点、规范化筛选条件、工单、统计及本次返回的分类目录计算。非空的描述条件参与快照校验，即使改词后仍查到同一批工单，下载也须使用新快照。能力标记和参数排列顺序不影响校验。快照不写入数据库，每次查询及下载都按当前身份重新校验站点权限。

### 导出统计与工单明细

将列表或统计的查询串原样附加到 `GET /api/stations/{sid}/defects/stats/export`。例如，`/api/stations/S1/defects/stats/export?startDate=2026-11-30&endDate=2026-12-01&status=archived` 导出两天内登记且当前已归档的虚构工单。沿用本站查询权限。成功返回 `{sid}-defects-stats.csv`，类型为 `text/csv; charset=utf-8`，带 UTF-8 BOM。空集只返回表头。

要下载与页面所见相同的版本，使用 `/stats/report` 的原筛选条件，另加一次返回的 `snapshot`。服务按当前数据重新核对，条件或结果已变更时返回 409 和刷新提示，不生成 CSV。即使工单数量和状态都没变，新增一条进展或调整分类也会触发重新查询。请刷新报表再导出。空值、重复或格式无效的快照返回 400。旧客户端省略 `snapshot` 时按当前数据正常导出，无法核对之前看到的版本。

文件按首列“行类型”区分内容。合计行展示缺陷数、未归档数和两种平均时长。七类分组与上表的统计字段逐一对应，每类的缺陷数之和等于合计，分组值对应下钻参数。类别按编号合并，分组显示当前名称，明细保留报缺时的原名称。每张工单占一条明细，顺序与列表一致。未知时间和时长留空，实际零秒保留，未计算消缺合格率。带逗号、引号或换行的文本按 CSV 规则转义，公式样式的单元格在原文前加单引号。

错误响应为 `{"error":"说明"}`。无效字段或类型返回 400，角色或站点越权返回 403，当前站点无对应对象返回 404。重复提交旧版本或对已归档缺陷操作返回 409，请重新读取详情。失败的操作不追加时间线。

## 独立测试

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

HTTP 服务通过 `modules.REGISTRY` 注册 `defects` 后调用 `initialize(db)`，再将站内请求交给 `handle(db, method, sid, tail, query, role, body)`。站点鉴权和写事务由服务统一处理。初始化按需创建分类快照表 `defects_category_versions`、时间记录表 `defects_event_times`、附图表 `defects_photos` 和轮次校验表 `defects_photo_rounds`。时间和附图按站点、工单及动作版本关联，附图另存步内顺序。既有工单表和时间线表结构保持不变，未填时间不回填，无图历史不增加字段。内置 `CATEGORIES` 仍供虚构样例初始化使用。
