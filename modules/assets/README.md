# 电力云平台 · 设备台账

站点、业主、厂家、设备、部件、参数、维护记录和示意图点位均为虚构样例。设备编号、名称、类型、型号、状态和内置说明附件沿用同站的 `devices(sid)`。站内示意图只接受宽高比例，不接入地理坐标、地图或定位服务。

## 接入

基址为 `/api/stations/{sid}/assets`。演示模式按本地 API 约定传 `X-Demo-Role`，本机账号模式沿用[服务端登录与站点范围](../../services/api/README.md)。operator 可在 S1 查询、标注、调整模型分类、维护登记资料和设置登记型号，reviewer 仅查询 S1，manager 仅查询 S1、S2。账号模式还受账号授权站点限制。下载返回文件，其他成功响应直接返回 JSON，失败返回 `{"error":"说明"}`。

|方法和相对路径|返回内容|
|---|---|
|GET 基址|设备数组，字段见下方示例|
|GET `/{deviceId}`|单台设备详情，含列表字段、部件 `components`、型号参数 `parameters` 和维护记录 `maintenanceRecords`|
|GET `/areas`|根节点为本站的树。节点含 `id, name, parentId, children, deviceIds, deviceCount`。根 ID 即站点 ID，父 ID 为空值。直属设备在 `deviceIds`，`deviceCount` 包含所有下级|
|GET `/types`|设备类型数组，每项含 `type, models, deviceCount`。`models` 为型号字符串数组|
|GET `/models`，GET `/models/{model}`|型号数组或单个型号，含 `model, type, manufacturer, deviceCount, deviceIds`。单个型号另含参数和本站该型号设备的维护记录|
|GET `/model-settings`|本站所有现役型号的[登记设置](#型号登记设置与确认)，含未设置、已启用、已停用和资料冲突|
|PUT `/model-settings/{model}`|按设置版本启用、停用或修订型号备注，返回完整设置|
|GET `/model-settings/{model}/history`|返回每次保存的完整设置，按版本倒序，未设置时返回 `[]`|
|PUT `/register/{deviceId}/model`|按台账和设置两份版本确认本站设备的现役型号，返回完整登记资料|
|GET `/model-classes`|模型分类节点数组，每项含 `stationId, id, name, type, parentId, custom, version, catalogVersion`，根的 `parentId` 为 `null`|
|POST `/model-classes`|在本站设备类型根下新增一个自建分组，返回完整节点|
|PUT `/model-classes/{id}`|修改自建分组名称，保留编号和既有设备归属，返回完整节点|
|GET `/model-classes/{id}/history`|自建分组的修订记录，版本倒序|
|PUT `/{deviceId}/binding`|变更模型分类，返回完整设备详情|
|GET `/{deviceId}/binding/history`|分类变更记录，按绑定版本倒序，初始返回 `[]`|
|GET `/components`，GET `/components/{componentId}`|部件数组或单个部件，含 `id, stationId, deviceId, name, model, serialNumber`|
|GET `/stats`|筛选后的设备与部件数量，整站另列手工台账的组件登记数量|
|PUT `/{deviceId}/position`|修改示意图位置或锁定状态，返回更新后的完整设备详情|
|GET `/register`|查询现有设备的[登记资料及 CSV 样表](#设备登记资料及-csv-样表)|
|GET、POST `/register/{deviceId}/attachments`|查询或逐份追加[设备登记附件](#设备登记附件)|
|GET `/register/{deviceId}/attachments/{id}`|核对站点、设备和附件编号后下载原件|

设备列表、`/types`、`/models`、`/stats` 共用以下可选参数。多个条件同时生效。每项只能传一次，省略未选条件，参数去除首尾空格后长度为 1 到 100。中文请用 `URLSearchParams` 等进行编码。

- `areaId` 包含选中区域及下级。设备的 `areaPath` 依次列出站点、各级区域 ID。
- `modelClassId` 选中通用分类时包含其下级。可与区域和锁定状态组合，例如 `?modelClassId=S1-MC-INV&areaId=S1-A1&locked=false`。
- `type`、`model`、`manufacturer` 精确匹配。`status` 为 `normal` 或 `warning`，`marked` 和 `locked` 为 `true` 或 `false`。
- `q` 在设备编号、间隔编码、名称、类型、型号、厂家和直属区域名称中做子串匹配，忽略大小写。
- 部件列表单独支持 `deviceId`、`areaId` 和 `q`，关键词检索部件名称、型号、序列号、部件和设备编号。

## 查询示例

新建样例库中，`GET /api/stations/S1/assets?areaId=S1-A1&status=warning` 返回一条设备。

```json
[{
  "id": "S1-D3", "stationId": "S1", "name": "逆变器 03",
  "type": "逆变器", "model": "DEMO-03", "manufacturer": "示例电气甲（虚构）",
  "status": "warning", "attachmentId": "S1-F3", "componentCount": 2,
  "bayCode": "S1-BAY-D3", "binding": {"modelClassId": "S1-MC-INV-B", "version": 1},
  "areaId": "S1-A12", "areaName": "二号方阵", "areaPath": ["S1", "S1-A1", "S1-A12"],
  "marked": true, "locked": false, "position": {"x": 0.16, "y": 0.58},
  "version": 1, "updatedAt": null
}]
```

`GET /api/stations/S1/assets/stats?areaId=S1-A1&status=warning` 使用相同条件。`capacityMW` 始终表示全站容量，`byArea`、`byModelClass` 分别按直属区域和直属模型分类汇总，每台设备在每个维度只计一次。无匹配时数量为零，`byStatus` 保留两个状态，其余分组为空对象。

`approvedMW`、`connectedMW` 与站点档案、生产电量统计共用虚构核定容量和并网容量，未维护时返回空值。设备台账按站计一次核定容量，任意一站缺值时合计留空。固定展示线路、主变、SVG、高压开关柜、接地变、箱变、风机、逆变器和组件，其他类型接在后面。各类型按 `byType` 的设备数量统计，组件与设备下的部件分开计算。设备分类未返回的列在页面与导出中均留空，明确返回的零值显示为 0。

```json
{
  "stationId": "S1", "capacityMW": 48, "total": 1, "componentCount": 2,
  "stationName": "晴川光伏一站（虚构）", "energyType": "光伏", "owner": "示例能源甲方（虚构）",
  "marked": 1, "unmarked": 0, "locked": 0,
  "byStatus": {"normal": 0, "warning": 1}, "byArea": {"S1-A12": 1},
  "byType": {"逆变器": 1}, "byModel": {"DEMO-03": 1}, "byModelClass": {"S1-MC-INV-B": 1}
}
```

### 整站手工台账的组件数量

`GET /api/stations/S1/assets/stats` 或仅传 `?areaId=S1` 时，另返回 `manualModules`。它只统计本站当前有效的手工档案，按设备类型精确匹配“组件”。例如，两条虚构档案分别登记 120 件和 180 件，返回 `{"records":2,"recorded":2,"quantity":300}`。

- `records` 是组件档案行数，`recorded` 是其中已填数量的行数。至少一行且全部填写时，`quantity` 才返回登记数量之和。缺一项或无组件档案时返回 `null`。
- 手工登记数量与接入设备的 `byType`、`total` 和设备下的部件数 `componentCount` 分开显示，不相加、不替代，不按容量推算。
- 查询下级区域或带设备筛选时省略 `manualModules`。旧服务也可能省略此字段，缺失时不能当作零。

## 维护记录与分类绑定

设备和型号详情中的 `parameters` 是带单位的参数数组，如 `{"name":"额定功率","value":250,"unit":"kW"}`。`maintenanceRecords` 是只读的虚构设备维护记录，每项含 `id, deviceId, at, title, result`，按东八区时间从新到旧排列。未收录时返回空数组。调整分类不会改变型号参数、维护记录、站内区域或位置。

每种设备类型预设一个通用分类和两个下级分类。先用本站 `/model-classes` 和设备详情选出同类型且不同于当前绑定的节点。通用分类和下级分类都可选。以下示例在尚未新建分组的虚构站把 S1-D3 调整至通用分类。

```http
PUT /api/stations/S1/assets/S1-D3/binding
Content-Type: application/json

{"modelClassId":"S1-MC-INV","version":1,"catalogVersion":0,"reason":"虚构台账复核，调整至通用分类"}
```

使用详情的 `binding.version` 整数，原因必填且不超过 1000 字。首次初始化的绑定版本为 1，成功后仅绑定版本加一。示例响应的 `binding` 为 `{"modelClassId":"S1-MC-INV","version":2}`。`GET /api/stations/S1/assets/S1-D3/binding/history` 返回变更数组，每项含 `deviceId, beforeModelClassId, modelClassId, version, reason, role, at`，保留变更前后分类 ID、变更后版本及操作角色。

从本次目录读取 `catalogVersion`。绑定的新旧分类均为预置时允许旧客户端省略该字段。涉及任一自建分组时必须带上，避免设备误入已改名的分组。类型不符、重复绑定当前分类或原因无效返回 400。越权返回 403，本站无该设备或分类返回 404。绑定版本或目录版本过期返回 409，请重新读取详情、目录和历史。失败不追加记录。

### 本站自建分组

本站运行员可以在现有通用分类下新增子组，再把同类型设备绑定进组。审核员和管理者只能查看授权站点。目录版本 `catalogVersion` 从 0 起，本站每次新增或改名加 1。分组版本 `version` 对预置节点固定为 0，自建分组从 1 起，每次改名加 1。设备的绑定版本和位置版本各自独立。下表以虚构初始目录为例。

| 操作 | 请求体 | 核对结果 |
| --- | --- | --- |
| POST `/model-classes` | `{"parentId":"S1-MC-INV","name":"资料核对组（虚构）","catalogVersion":0,"reason":"按虚构清单建组"}` | 新组 `custom` 为 true，版本 1，目录版本 1，组内暂无设备 |
| PUT `/S1-D3/binding` | 用新组编号作 `modelClassId`，传设备详情中的绑定版本、目录版本 1 和变更原因 | 组内可见该设备，通用分类下仍只计一次 |
| PUT `/model-classes/{新组编号}` | `{"name":"复查组（虚构）","version":1,"catalogVersion":1,"reason":"调整虚构组名"}` | 原编号、原设备归属，分组版本 2，目录版本 2 |

名称和原因均需填写，去除首尾空白后分别不超过 40 和 200 个字符，避免控制字符。同站同类型的名称经 Unicode NFKC 和大小写折叠后不能重复。预置分类不可改名。分组不支持更换父级、变更设备类型或删除。历史记录包含当次节点以及 `previousName, reason, role, at`，第一次的原名为空值。设备绑定历史只记录分类编号，查阅历史名称请对照分组修订记录。

升级前备份业务库。启动时会建立 `assets_class_revisions`，初始为空，保留现有绑定、位置、锁定状态和部件。旧版服务无法解析自建分组。需要回退时，使用与旧版配套的升级前备份，另存新库供核对。

## 标注与锁定

所有区域共用一张站内示意图，左上角为原点，向右、向下为正。将相对示意图左上角的水平、垂直偏移量分别除以示意图宽、高得到 `x, y`。两者必须同时提供，均为闭区间 [0, 1] 内的数字，或同时为 `null` 以清除标注。未标注时 `position` 为 `null`，不能锁定。移动图标不改变区域归属。

缩放与标记显隐只影响前端视图，保存时以完整示意图为基准。以下为新建样例库中连续发送到 `PUT /api/stations/S1/assets/S1-D7/position` 的 JSON 请求。实际使用须读取上次响应中的顶层整数 `version`。

|操作|请求体|
|---|---|
|标注，可同时锁定| `{"x":0.72,"y":0.65,"version":1,"locked":true}` |
|单独解锁| `{"version":2,"locked":false}` |
|移动| `{"x":0.61,"y":0.85,"version":3}` |
|清除| `{"x":null,"y":null,"version":4}` |

已标注设备可单独提交 `locked` 和 `version` 锁定或解锁。锁定后必须先独立解锁才可移动或清除。每次成功版本加一，`updatedAt` 从初始的 `null` 变为东八区 ISO 8601 时间。参数错误返回 400，无权限返回 403，本站找不到对象返回 404。版本过期或点位已锁定时移动、清除返回 409，需刷新详情后再操作。

## 型号登记设置与确认

以下四个接口均不接受查询参数。型号状态仅控制本站后续登记。原 `/models` 和 `/types` 仍按现役设备筛选，台账确认不会更换设备型号或改变参数、附件、告警、分类、位置及统计。不同站的同码型号独立。

1. 从 `GET /model-settings` 找到本站型号。每项含 `stationId, model, type, manufacturer, deviceIds, status, version, note, reason, at, role`。未配置时 `status` 为 `pending`、版本为 0，备注及原因为空串、时间和角色为 `null`。启动仅补建 `assets_model_settings` 表，不补写旧历史。同码设备的类型或厂家缺失、不唯一或与最新设置不符时，状态为 `conflict`，类型和厂家均返回空串，暂不能设置或确认。
2. 运行员提交以下虚构示例。类型和厂家按目录核对。首次可启用或停用，此后必须改变状态或备注。备注和原因去除首尾空白，备注可空、最多 300 字，原因必填、最多 200 字。

   ```http
   PUT /api/stations/S1/assets/model-settings/DEMO-03
   Content-Type: application/json

   {"version":0,"type":"逆变器","manufacturer":"示例电气甲（虚构）","enabled":true,"note":"","reason":"虚构样例核对"}
   ```

   成功返回 `enabled` 或 `disabled` 及递增后的版本，`role` 为 `operator`，`at` 为东八区时间。列表的 `deviceIds` 随当前目录更新，`GET /model-settings/DEMO-03/history` 固定保存每次设置时的本站设备编号。
3. 读取 `GET /register/S1-D3` 和最新设置。仅可确认本站已启用、包含该设备且与现役型号、类型及厂家一致的条目。新库中可在上一步成功后提交以下请求。

   ```http
   PUT /api/stations/S1/assets/register/S1-D3/model
   Content-Type: application/json

   {"version":1,"model":"DEMO-03","settingVersion":1}
   ```

   台账版本变为 2，新增 `modelConfirmation`，含 `model, type, manufacturer, settingVersion, registerVersion, at, role`。`registerVersion` 固定为确认后的台账版本。未确认时省略整个对象。停用不清空旧确认，重新启用后可按新设置版本再次确认。
4. 字段、类型、长度或无变化的设置请求不合法时返回 400，越权 403，本站无对应资源 404。版本过期、资料冲突、未启用、型号与设备不符或同一设置版本重复确认返回 409，请刷新后核对。回执不明时请先查设置或台账历史。

## 设备登记资料及 CSV 样表

只补齐本站已有设备的资料。设备编号来自 `devices(sid)`，不会通过登记或导入新增设备、改变归属或改写设备型号、告警、容量和示意图位置。以下均为虚构样例。operator 可在授权站点修订、预检和确认。reviewer 与 manager 仅可在各自的授权站点查看、下载和回查。

下表路径相对 `/api/stations/{sid}/assets/register`。

|方法和路径|用途|
|---|---|
|GET 基址，GET `/{id}`|按设备目录顺序返回资料数组，或返回单台设备的资料|
|PUT `/{id}`|提交资料版本及下列五个字段，返回该设备的新版本资料|
|PUT `/{id}/model`|仅[确认登记型号](#型号登记设置与确认)，沿用台账版本和修订历史|
|GET `/{id}/history`|返回每次修改后的资料，附加 `at, role, batchId`，按版本倒序。单笔修改的批次 ID 为 `null`。无修订返回 `[]`|
|GET `/export`|下载包含本站当前值及版本的 UTF-8 CSV 样表，带 BOM|
|GET `/export.xlsx`|下载本站七列 Excel 工作簿，保留设备与资产编号文本和当前版本|
|POST `/import`|先预检，再使用同一份 CSV 全文确认|
|POST `/import.xlsx`|先预检，再使用同一份工作簿的 Base64 和预检标识确认|
|GET `/imports`，GET `/imports/{batchId}`|成功批次摘要数组，最新在前，无记录返回 `[]`。单个批次另含变更行快照|

例如，在新库中用 `PUT /api/stations/S1/assets/register/S1-D2` 提交下列资料。响应还含 `id` 和 `stationId`，版本从 1 加至 2。台账版本独立于位置和模型分类版本。

```json
{
  "version": 1,
  "assetCode": "DEMO-INV-02",
  "commissionedAt": null,
  "registeredAt": "2026-11-05",
  "organization": "示例运维单位（虚构）",
  "note": "虚构台账资料复核"
}
```

日期按 `YYYY-MM-DD` 校验，两项都可单独留空。JSON 可传 `null` 或空串，响应中空日期为 `null`。资产编号必填，最多 64 字，本站内按 Unicode 兼容规范化后忽略大小写判重。运维单位和备注可为空，分别最多 80 字、300 字。文本去除首尾空白，禁止以 `=`、`+`、`-`、`@` 等公式符号开头。

### 整批导入与回查

普通修订和七列样表均不能指定确认快照，停用后仍可更新其他资料。后续修订保留原 `modelConfirmation`，历史及导入批次保留各自写入时的值。确认型号导致台账版本变化时，含该设备的旧版样表需要重新预检。

两种格式均以第 1 行为表头。设备和资产编号请按文本填写，日期建议用 `YYYY-MM-DD` 文本。保留前导零，避免把编号转成数值。日期、运维单位或备注留空会清除原值。每个设备只保留一行，最多 100 条。下载含本站全部设备，不受当前筛选影响。仅运行员可预检或确认，其他获授权的角色可下载和查询。

**Excel**　从 `/export.xlsx` 下载虚构样表，保留一张可见工作表和 A 至 G 七列。只填纯值，不使用公式、合并单元格、外部引用或宏。文件上限为 256 KiB，解压后合计不超过 2 MiB。七列有效数据连同表头按 UTF-8 CSV 计不超过 24 KiB。工作表中间的空行跳过，单元格内换行不改变后续行号。预检和批次明细保留原工作表行号。

向 `/import.xlsx` 发送 `{"preview":true,"xlsx":"工作簿原始字节的标准 Base64"}`，不含文件路径或 URL 前缀。核对预检后发送 `{"preview":false,"xlsx":"完全相同的 Base64","previewId":"预检返回值"}`。预检只读，确认时核对站点、格式、整份原件和参与行版本。文件重新保存后即使显示相同，也应重新预检。工作簿只在内存中读取，成功批次仍按下述第 4 步回查。

**核对写入版本**　Excel 和 CSV 预检中有变更的行还会返回 `nextVersion`，即成功写入时应有的台账版本。后台核对确认回执和本次批次详情的站点、计数、行号、设备编号、资产编号和版本。连续两批只改备注时，后一批不会把前一批的旧回执当作成功。确认响应缺失或不符时请先从“核对导入记录”查看实际写入情况，避免重复提交。连接未返回预期版本的原 CSV 服务时，预检通过后再读一次本站台账以核对版本。

**CSV**

1. 下载最新样表。可只保留待修改的设备行，保留原表头、设备编号和版本。文件最多 24 KiB、100 条数据，可带 BOM，跳过空行。备注含逗号、双引号或换行时按 CSV 规则引用。下例适用于新库中的两台虚构设备。

   ```csv
   设备编号,版本,资产编号,投运日期,登记日期,运维单位,备注
   S1-D1,1,DEMO-INV-01,2025-06-01,2025-06-03,示例运维单位（虚构）,虚构登记示例
   S1-D3,1,DEMO-INV-03,2025-09-12,,示例运维单位（虚构）,虚构登记示例
   ```

2. 预检发送 `{"preview":true,"csv":"样表全文"}`，不写入数据。返回 `stationId, total, valid, invalid, changed, unchanged, previewId, rows`。每行含 `line, id, assetCode, changed, errors`，行号按文件中的起始物理行计算。版本过期、字段不合规、重复设备、重复资产编号和非本站设备都会标记。文件不可解析返回 400，可解析的错误行在 200 的预检结果中逐行列出。存在错误或全部未变时 `previewId` 为空，不能确认。
3. 确认发送 `{"preview":false,"csv":"同一份样表全文","previewId":"预检返回值"}`。按站点核对文件并在写事务内重验所有行。按最终编号判重，同一批内可互换资产编号。只更新发生变化的行，每行版本加一。文件变化、版本冲突、编号被占用或重复确认返回 409，整批无写入，需重新预检。无权限返回 403，读取未知设备或批次返回 404。
4. 确认成功返回批次详情 `id, stationId, at, role, total, imported, unchanged, rows`。用 `/imports/{batchId}` 回查，`rows` 保留本批变更后的字段及原始 `line`。后续单笔修订不会改写快照。仅保存版本、批次和文件摘要，不保存原文件。

## 设备登记附件

仅供本机虚构样例。请勿上传现场文件、个人资料或其他真实数据。附件按站点和现有设备独立追加，同名文件各有独立编号，不覆盖旧件。设备的内置说明附件、登记修订历史、型号确认和七列 CSV 保持原样。本地示例不提供替换、删除或外部同步。

基址为 `/api/stations/{sid}/assets/register/{deviceId}/attachments`，不接受查询参数。运行员可在授权站点追加，审核员和管理者只能在授权站点查看和下载。各请求均使用完整设备编号。

1. GET 基址返回 `{stationId, deviceId, registerVersion, version, items}`。`registerVersion` 是当前登记版本，`version` 是该设备累计追加的附件数。空清单为版本 0、`items: []`。各项按附件序号升序排列。
2. POST 基址仅接受以下五个字段。示例中的测试文本为程序生成的虚构资料。实际选择文件时生成独立的 32 位小写十六进制 `requestId`，两个版本均取自清单。

   ```json
   {
     "registerVersion": 1,
     "version": 0,
     "requestId": "7ec399a7a8014804b2b161bcc219ebbe",
     "name": "虚构示例.txt",
     "dataUrl": "data:text/plain;base64,c2FtcGxlCg=="
   }
   ```

   每份原件最多 512 KiB。原名为 1 至 128 个可打印字符，不含路径、控制字符和首尾空白。后缀不区分大小写，必须对应实际内容及以下固定前缀。前缀后使用标准 Base64，不换行。

   |文件后缀|数据前缀|原件校验|
   |---|---|---|
   |`.png`|`data:image/png;base64,`|沿用[图片校验](../evidence/images.py)|
   |`.jpg`、`.jpeg`|`data:image/jpeg;base64,`|沿用 JPEG 校验，下载名统一使用 `.jpg`|
   |`.txt`|`data:text/plain;base64,`|非空 UTF-8 纯文本，允许制表、回车、换行和开头的 BOM|

3. 成功返回 200 和一条元数据，字段与清单单项相同。包括 `stationId, deviceId, id, registerVersion, version, requestId, name, mime, size, sha256, uploadedAt, role`，不含文件正文。`id` 为独立随机的 32 位小写十六进制编号。`version` 比提交值大 1，单项的 `registerVersion` 固定为上传时的登记版本。追加不会提高登记版本。`size` 按原件字节计，`sha256` 为 64 位小写十六进制摘要，`uploadedAt` 为带东八区偏移的时间，`role` 为 `operator`。
4. 未收到回执时，向同一设备原样重发。即使后续已有新附件或登记已修订，仍返回该请求的原始回执，不重复计数或记录操作。复用请求号更换文件、名称或版本，以及新请求使用过期版本均返回 409。请保留文件并刷新核对，不自动套用新版本。
5. GET `/{id}` 只返回本站该设备名下的原始字节。下载前复核登记归属、格式、大小及 SHA-256，损坏返回 409。下载名为 `电力云平台-设备资料-{id}` 加对应固定后缀。服务提供 `Content-Digest`，客户端可结合清单校验字节数和摘要。输入不合规返回 400，无权限返回 403，设备或附件不属于该范围返回 404。旧服务若不支持附件接口，保留原有台账操作。

初始化在原登记表之后创建 `assets_register_attachments`，外键关联上传时的登记版本，站点、设备与附件序号或请求号分别组成唯一键。原件随业务库保存。追加和操作记录共用请求事务，操作记录只引用设备编号和附件序号，不携带文件名和正文。

## 验收

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

1. 查询 S1 的树、分类、型号和统计，应有 8 台设备、5 类、8 个型号、16 个部件、6 个标注。发电区含两个方阵，共 4 台逆变器。
2. 按查询示例找到 S1-D3，核对设备详情的部件与 `/components?deviceId=S1-D3` 相同，型号 `/models/DEMO-03` 的设备列表含 S1-D3。
3. 按表标注并锁定 S1-D7，确认标注总数为 7。重试旧版本、在锁定状态下移动，均应返回 409。解锁并移动，重启服务后确认位置保留，再清除点位。
4. 用 manager 查询 S2，告警设备应为 S2-D5。查询 S2 下的 S1-D3 应返回 404。用 operator 访问 S2、用 manager 或 reviewer 修改 S1 点位，均应返回 403。
5. 核对 S1-D3 和 DEMO-03 的参数与单位一致。选中逆变器通用分类，按锁定状态筛选。按示例变更分类并核对历史与分类数量，再用旧版本重试应返回 409。改用当前版本提交箱变分类应返回 400，历史仍仅有一条。
6. 在登记样表中填入两个相同资产编号，确认预检标出两行且资料不变。改为不同编号后整批确认。复查批次详情、设备修订历史和原设备统计。重试原确认请求应返回 409，重启后仍只有一个成功批次。
7. 在两台设备下分别追加同名的虚构文本，按附件编号回读每份原件。修订登记后原样重发首次请求，确认回执不变、清单无重复项。另一台设备的编号不能用于下载此文件。
