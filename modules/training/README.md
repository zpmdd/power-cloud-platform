# 电力云平台 · 安全培训与持证

仅用于本地演示。人员、编号、项目部、培训及全部附件均为虚构样例，请勿填入真实资料。页面展示复审时间提示，不能作为资质认定或上岗依据。

## 接入

Python 3.9 标准库，使用统一站点服务的 SQLite 连接和事务。注册站点资源 `training`，初始化时调用 `initialize(db)`，请求由 `handle(db, method, sid, tail, query, role, body)` 处理。模块维护 `training_records`、`training_photos`、`training_certificates` 和 `training_certificate_history`。旧库增加空的培训图片表，保留原表结构。重复初始化保留已有修改、原图及最初设定的复审日。

以下路径相对于 `/api/stations/{sid}/training`。演示模式使用 `X-Demo-Role` 选择角色。本机登录模式由统一服务核对登录状态，并取允许站点与角色范围的交集。运行员 `operator` 可在 S1 读写，审核员 `reviewer` 只读 S1，管理者 `manager` 可读 S1 和 S2。演示角色不提供正式身份验证。所有可读角色均可预览材料及导出授权站点的培训记录和证件。

| 方法与路径 | 说明 |
| --- | --- |
| GET / 或 /records | 按月或培训日期区间查询，支持项目部、培训项目名称、培训内容及综合关键词筛选。 |
| GET /records/export | 按培训列表相同的条件和顺序导出 CSV，可带列表的 `snapshot` 核对版本。 |
| GET /records/{id} | 单条培训记录，含自动生成的 `attachments`、上传能力 `photoUploads` 和图片清单 `photos`。 |
| POST /records/{id}/photos | 运行员按当前版本一次追加 1 至 3 张虚构图片，返回更新后的完整详情。 |
| GET /records/{id}/photos/{photoId} | 在授权站点按培训号和图片号读取已校验的原图。 |
| POST /records | 新增，返回保存后的单条记录。 |
| PUT /records/{id} | 完整更新培训字段，需传当前 `version`。 |
| GET /certificates | 按复审日期、证件编号升序返回证件台账、筛选项和统计，结构见下文。 |
| GET /certificates/{id} | 单条证件及基于东八区当天的复审状态。 |
| GET /certificates/export | 默认按台账顺序返回带 UTF-8 BOM 的 CSV 明细，传 `groupBy` 时导出分组统计。 |
| POST /certificates | 新增，返回单条证件。 |
| PUT /certificates/{id} | 完整更新在册证件字段，需传当前 `version`。 |
| POST /certificates/{id}/void | 运行员确认作废，需传 `version`、`confirm`、`reason`。 |
| GET /certificates/{id}/history | 本站单证历史，按版本从新到旧。 |
| GET /certificates/voided | 本站作废记录，按作废时间从新到旧，不沿用在册筛选。 |

成功直接返回 JSON、CSV 或原图。两类单条记录均有字符串 `id`、`stationId`、整数 `version`（从 1 递增）和东八区 `updatedAt`。新增只提交业务字段，更新在业务字段外增加 `version`，服务端计算字段不可回传。失败返回 `{"error":"说明"}`，参数错误 400、越权 403、本站无此对象 404、版本冲突 409。筛选条件可省略，空值、重复项和未知参数会被拒绝。

## 月度培训

按月查询返回 `{stationId, month, projects, titles, attendees, records, snapshot}`。默认月份为 2026-11，样例月份为 2026-10 至 2026-12。`attendees` 是筛选范围内的签到人次之和。没有个人名单，无法推算去重人数。零人签到的培训保留在记录数中。页面按签到人数大于零计算已签到场次。

候选按完整名称去重、排序。`projects` 是本站所选期间内的项目部。`titles` 是同一期间内符合项目部条件的培训项目，包含未签到场次。选择一个培训项目或输入其他关键词后仍可改选同一范围内的其他项目。变更站点、月份、起止日或项目部范围时，页面清空已选培训项目全称。

- **培训日期** 按记录的 `date` 查询。`GET /records?dateFrom=2026-10-26&dateTo=2026-11-06` 含首尾两天，允许跨月和跨年。可单独指定任一端，格式为 YYYY-MM-DD。此时返回 `month: null` 并增加 `dateFrom` 和 `dateTo`，未指定的一端为 null。日期与 `month` 混用、重复参数、无效日期和起止倒置返回 400。清空起止日期后页面回到原月份。
- **培训项目全称** 使用 `titleExact`，例如 `GET /records?month=2026-11&titleExact=班组安全交流（虚构）`。去掉首尾空白后精确匹配，区分字母大小写，最长 100 字。同一名称可能有多场培训，逐场保留记录和签到人数。
- **培训项目名称与内容** 分别用 `title` 和 `content`，仅在对应字段中查找包含指定文字的记录，忽略字母大小写，查询值各限 100 字。可与培训项目全称叠加，条件须同时满足。例如 `GET /records?dateFrom=2026-10-01&dateTo=2026-11-30&title=安全交流&content=待确认问题` 可按同名培训的内容进一步筛选。
- **项目部全称** 为页面默认方式。`GET /records?month=2024-02&projectExact=虚构甲部` 按完整项目部名称精确匹配，去掉首尾空白，保留字母大小写，最长 60 字。与证件、检查和隐患的项目部筛选一致。
- **项目部关键词** 沿用旧参数 `project`，在项目部名称中查找包含指定文字的记录，忽略字母大小写。两个项目部条件互斥，同时传入返回 400。留空时省略参数，查询当月全部项目部。
- **综合关键词** 如 `GET /records?month=2026-11&keyword=交流`，在培训项目、内容或负责人中查找。与项目部、名称、内容和日期条件同时传入时取交集。

在一组虚构月度数据中，“虚构甲部”两条签到人数为 3 和 0，“虚构甲部二组”一条为 5。查询“虚构甲部”时，全称模式显示 2 条记录、已签到 1 场、3 人次，关键词模式显示 3 条记录、已签到 2 场、8 人次。旧服务明确拒绝月查询的全称参数时，后台用原查询取得候选记录，再按完整名称核对明细和人次。旧服务拒绝日期范围或分列条件时，页面提示重置后用原月份和综合关键词查找。

在同一项目部另建虚构培训“档案复盘”两场，签到 3 人和 0 人，再建“档案复盘续篇”一场，签到 5 人。名称关键词“档案复盘”合计 8 人次，选择培训项目全称“档案复盘”后只有前两场，合计 3 人次。按记录编号打开图文详情，若版本已变，页面提示刷新。

培训导出使用列表的全部查询条件，另传 `snapshot`。例如先查 `GET /records?month=2026-11&titleExact=班组安全交流（虚构）`，再查 `GET /records/export?month=2026-11&titleExact=班组安全交流（虚构）&snapshot={列表返回值}`。站点、查询范围、命中记录编号或版本发生变化时返回 409，刷新列表后再导出。直接请求时省略 `snapshot` 则导出当前结果。文件使用带 UTF-8 BOM 的 CSV，每场一行，含签到人数、记录编号与版本，签到人数列相加即列表人次。空结果只返回表头，页面禁用导出。旧服务未提供 `titles` 或 `snapshot` 时仍可按原月份查询，对应的全称选择或导出停用。

`POST /records` 虚构请求示例

```json
{
  "date": "2026-11-21",
  "project": "示例一部（虚构）",
  "title": "档案复盘（虚构）",
  "owner": "讲师乙（虚构）",
  "content": "核对两组虚构档案，整理交流记录。",
  "attendees": 6,
  "assessment": "已完成交流。"
}
```

日期使用 YYYY-MM-DD。项目部、负责人各 1 至 60 字，标题最多 100 字，内容最多 2000 字，签到人数为 0 至 9999 的整数，评估选填且最多 500 字。返回以上字段及 `status`。演示状态按录入内容推算，零人签到为 `planned`，签到后为 `held`，签到并填写评估为 `evaluated`。零人签到时不可填评估。

`GET /records/S1-T1106` 的 `attachments` 依次为 SVG 进度图与多页 PDF。每项仍提供 `{name, mime, base64}`，下载时解码完整文件。PDF 增加 `pageCount` 与 `pages`，每一页的 `{page, heading, fields, pdfBase64}` 提供从 1 开始的页码、标题、字段文字和该页单独的 PDF。由同一版本即时生成，复用 `modules.tickets.pdf.render_pdf`，不读取票据记录。长段落合并连续空白并分行续页，原文保留在详情。阅读器不支持中文字体替代时可切换至同页文字。

### 追加和核对培训图片

仅限本机虚构样例。原图会保留附带信息，请勿上传现场照片或人员资料。图片不作为个人签到、正式发布或归档审批凭据。

培训详情返回 `photoUploads: true` 表示服务支持追加图片。`photos` 初始为 `[]`，已有培训不补图。使用未提供该标志的旧服务时，仍可查看原有图文和 PDF，升级后再核对图片清单。列表、CSV、原培训新增与修订的响应字段保持不变。

向 `POST /records/{id}/photos` 提交 `{version, photos: [{name, dataUrl}]}`，只传这些字段。版本为当前培训记录的正整数版本号。每次 1 至 3 张，每张原始大小最多 512 KiB，整个 JSON 请求体最多 4 MiB。文件名须可打印且不含路径，去首尾空格后保留原大小写，长度为 1 至 128 个字符。PNG 对应 `.png`，JPEG 对应 `.jpg` 或 `.jpeg`，扩展名忽略大小写。将原字节按标准 Base64 编码，前置 `data:image/png;base64,` 或 `data:image/jpeg;base64,`。服务复用 `modules.evidence.images.decode` 核对图像结构和格式。

同一批全部有效才会写入。每批培训版本递增一次，和图片、站内“追加培训图片”操作记录一起提交。已有培训字段、签到人次和状态不变，旧列表快照需刷新。过期版本重试返回 409。未收到保存回执时先重读详情，按版本、顺序和摘要核对，避免换新版本重复追加。修订文字会保留旧图片。没有图片替换、删除或跨培训引用接口。

详情清单仅含 `{id, name, mime, size, sha256, version, position, uploadedAt}`。按追加形成的培训版本、该批从 1 开始的位置升序排列。`uploadedAt` 等于该批培训的 `updatedAt`，`size` 为原图字节数，`sha256` 为原图的 64 位小写十六进制摘要。同名图片各有独立的 32 位小写十六进制图片号。

授权角色用 `GET /records/{id}/photos/{photoId}` 读取原字节。两条图片接口均不接受查询参数。站内培训号与图片号不匹配或图片行不存在返回 404。读取时核对长度、摘要和格式，原图缺损返回 409 并提示核对备份。成功返回 `image/png` 或 `image/jpeg` 和 `Content-Digest`，下载文件名由平台前缀、图片号和格式生成。全库备份恢复后可按原号再次核对原图。

## 证件与统计

`POST /certificates` 虚构请求示例

```json
{
  "personId": "DEMO-08",
  "person": "学员戊（虚构）",
  "department": "运行部",
  "project": "示例一部（虚构）",
  "category": "电工证",
  "number": "DEMO-C08",
  "reviewDate": "2026-12-08"
}
```

七项必填。文本各最多 60 字。人员编号和证件编号以英文字母或数字开头，允许点、短横线、下划线，保存时转大写。证件编号站内唯一，同一站内同一人员编号须对应一致的姓名、部门和项目部。姓名相同而编号不同按不同人员统计。

`GET /certificates?asOf=2026-12-01&status=due&person=DEMO-08` 在上述新增后返回一张剩余 7 天的证件。所有筛选条件取交集。

| 参数 | 规则 |
| --- | --- |
| department / project / category | 部门、项目部、证件类别，分别精确匹配 |
| person | 姓名或人员编号，部分匹配 |
| personId | 按台账返回的人员编号精确匹配，供人员分组查明细 |
| urgent | 传 `1` 仅查 0 至 7 天内复审的证件 |
| snapshot | 传回首次查询的版本标识，并保持相同 `asOf`，站内证件变更后返回 409 |
| reviewFrom / reviewTo | 复审日期起止，YYYY-MM-DD，含两端，可只给一端 |
| asOf | 计算状态的日期，默认东八区当天。使用当前台账，不回溯历史版本 |
| status | `valid` 有效、`due` 即将到期、`expired` 已过期 |

复审范围只筛选当前在册证件的复审日期。改期会使记录移出原日期范围，作废后也会退出统计。查询过去月份时，`asOf` 只改变状态计算日，`snapshot` 用于检查当前版本是否一致。这些结果无法还原当月台账或计算换证次数。

每条在册证件增加 `asOf`、`daysToReview`（复审日期减计算日期）、`status` 和布尔值 `urgent`。剩余大于 30 天为有效，0 至 30 天为即将到期，其中 0 至 7 天标记紧急，负数为已过期。状态在读取时计算，没有外发通知。

在册列表返回 `stationId`、`asOf`、`snapshot`、`certificates` 和以下字段。

- `filters` 提供本站在册证件的 `department`、`project`、`category` 候选数组。
- `summary` 为 `{total, people, valid, due, urgent, expired}`。证件总数等于有效、即将到期与已过期之和，紧急数已包含在即将到期中。人数按站内人员编号去重，含仅有过期证件者。
- `byCategory`、`byDepartment`、`byPerson` 分别在相同统计字段上增加 `category`、`department`、`personId/person/department/project`。一人多类证件时各类人数之和可能大于总人数。
- 空筛选结果返回空明细、空分组及零合计。CSV 使用相同条件和 `asOf`，有公式前缀的文本添加单引号保护。

### 从统计查看明细与导出

以下为本地演示规则。统计视图按当前分组导出 `GET /certificates/export?groupBy=category`、`department` 或 `person`，包含占比、分组人数、各状态证件数和去重后的合计。点击任一非零证件数或复审状态数量，沿用原查询条件与 `asOf`、`snapshot`，再按行增加 `category`、`department` 或 `personId`，按列增加 `status` 或 `urgent=1`。明细窗口和台账导出不传 `groupBy`。旧请求可省略 `snapshot`，以查询时的最新数据为准。

### 确认作废和历史

`POST /certificates/S1-C1/void` 的虚构请求示例为 `{"version":1,"confirm":true,"reason":"虚构档案重复录入"}`。须核对人员、证件编号，确认并填写 1 至 240 字原因。作废后版本增加，保留原编号，详情返回 `status=voided`、`voidReason`、`daysToReview=null`、`urgent=false`。在册台账、筛选项、统计及 CSV 排除已作废证件。不能重复作废、修改或复用证件编号。培训记录与附件不受影响。

历史事件含 `stationId, certificateId, version, action, at, role, reason, fields`，记录对应的七个业务字段。新增、修改、作废分别为 `create, update, void`。旧库和初始样例以现存版本为 `baseline`，只记录可知的字段和更新时间，角色留空，不推测更早的版本。记录演示角色，不保存个人登录信息。作废为本机演示中的不可逆操作。

## 本地验收

从仓库根执行，无需先启动服务。测试使用内存库或自动清理的临时库，HTTP 测试由系统分配本机端口。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/training -v
```

1. 新库的 S1 查询 2026-11，应有 3 场、20 人次。打开图文详情，查看进度图、预览 PDF 并下载。切至无样例月份核对空状态。
2. 新增上述培训，再修改人数并刷新，核对月合计和图文版本。重复提交旧版本应收到 409。
3. 新库的 S1 初始有 5 证、4 人。新增上述证件，按人员筛选并核对类别、部门、人员三个视图和 CSV。修改复审日，核对状态随之变化。
4. 切换只读角色，确认不能录入。管理者切至 S2 后查 S1 对象应为 404，运行员访问 S2 应为 403。
5. 统计页按人员查看一人多证的明细，导出并与分组表逐项比对。在另一页面修改后，旧页面的下钻和导出应要求刷新。
6. 作废前先取消并核对版本不变，再填写原因且勾选确认。检查在册合计减少一证、作废记录及历史仍可访问，培训记录和多页 PDF 保留。
7. 对同一场培训追加两张同名、内容不同的虚构图片。核对批次版本、序号、原始字节及摘要。修订标题后再按原号下载，核对图片不变、签到人次相同，旧快照导出返回 409。
