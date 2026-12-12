# 电力云平台 · 两票档案

供本地演示查阅工作票和操作票。全部条目及 PDF 都是程序生成的虚构样例。每页标明用途，无现场作业内容、签名或印章。仅支持查阅和下载，不提供开票、审批、签署或作业许可功能。

## 模块接入

启动时由站点业务路由在 SQLite 连接上调用 `initialize(db)`。该函数按站点及档案编号幂等写入 `tickets_archive`，事务交由调用方管理。2026 年 10、11、12 月各站每月 4 条，每个票种 2 条。PDF 按条目即时生成，无需外部附件目录或额外 Python 包。

`handle(db, method, sid, tail, query, role, body)` 仅接受 GET。以下路径以 `/api/stations/{sid}/tickets` 为前缀。演示模式使用 `X-Demo-Role`，运行员 `operator` 和审核员 `reviewer` 可读 S1，管理者 `manager` 可读 S1、S2。本机账号模式使用统一登录会话，访问范围取账号站点与角色范围的交集。列表、详情、导出、附件及单页均受同样的站点约束。

| 相对路径 | 返回内容 |
| --- | --- |
| 根路径 | 档案数组，按归档日期降序、同日编号升序。无结果返回 `[]`。 |
| `/export` | 使用与列表完全一致的筛选和顺序，返回带 UTF-8 BOM 的 CSV 附件 `{sid}-tickets.csv`。列含站点编号、电站、档案编号、票种、档案名称、档案状态、归档日期、附件名称。无结果时仅返回表头。 |
| `/{id}` | 单条档案，增加 `stationName` 和 `attachment`。 |
| `/{id}/attachments/{attachmentId}` | 完整的两页 PDF。模块返回 `(filename, "application/pdf", bytes)`，HTTP 层按二进制附件发送。 |
| `/{id}/attachments/{attachmentId}/pages/{n}` | JSON，包含 `page`（从 1 开始）、`pageCount`、`heading`、`fields`（有序的标签和值组成的二元数组）与 `pdfBase64`（单页 PDF 的 Base64）。单页复用整份文件中的对应内容流，保留原页码。 |

## 列表及导出筛选

| 参数 | 规则 |
| --- | --- |
| `month` | 归档月份 YYYY-MM。沿用默认 2026-11，按日期或编号回查时不套用默认月份。 |
| `startDate`、`endDate` | 归档日期 YYYY-MM-DD，包含首尾，允许只传一端、跨月或跨年。不能和 `month` 同用。 |
| `number` | 档案编号的字面子串，忽略大小写，最多 60 字。单独传入时回查本站所有月份，指定日期条件时仅查对应时段。 |
| `type`、`status` | 票种 `work` 工作票、`operation` 操作票。档案状态 `archived` 已归档、`voided` 已作废。省略参数表示全部。 |
| `q` | 保留原有编号或名称搜索，字面子串匹配，编号忽略大小写，最多 60 字。与其他条件同时使用时取交集。 |

状态为虚构档案标记。每月 5 日的工作票和 12 日的操作票样例预设为已作废，原附件仍可回查。状态仅在列表、CSV 和详情中显示，原始 PDF 保持不变。无需迁移或回写旧表，已有记录与预设样例不完全一致时沿用已归档语义。没有修改接口或状态流转。

示例查询 `GET /api/stations/S1/tickets?month=2026-11&type=work&q=20261126` 返回

```json
[
  {"id":"S1-W-20261126","stationId":"S1","type":"work","title":"档案目录核对（虚构）","archivedOn":"2026-11-26","status":"archived"}
]
```

示例详情 `GET /api/stations/S1/tickets/S1-W-20261126` 返回

```json
{
  "id":"S1-W-20261126",
  "stationId":"S1",
  "type":"work",
  "title":"档案目录核对（虚构）",
  "archivedOn":"2026-11-26",
  "status":"archived",
  "stationName":"晴川光伏一站（虚构）",
  "attachment":{
    "id":"S1-W-20261126-PDF",
    "filename":"demo-S1-W-20261126.pdf",
    "mediaType":"application/pdf",
    "pageCount":2
  }
}
```

前端通过统一请求工具访问当前站点。将单页解码为 `application/pdf` Blob，翻页和关闭预览时释放旧 URL。中文使用阅读器提供的简体中文字体，阅读器不可用时可按 `fields` 显示相同内容。下载使用附件路径，不加 `/pages/{n}`。共享函数 `render_pdf(label, pages, selected=None)` 接收标题及按顺序排列的页面，每页有 `heading` 和 `fields`，可指定从 1 开始的单页序号。

错误按统一格式返回 `{"error":"..."}`。无效、重复、空白或额外的查询参数返回 400。无该站权限或尝试写入返回 403。条目不存在、票号与附件不匹配、页码越界返回 404。即使管理者有两站权限，也必须使用档案所属站点。

## 验证

在仓库根目录运行

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/tickets -v
```

统一 API 挂载后，可按以下步骤复验。

1. 在 S1 选择 2026 年 11 月，切换工作票和操作票，各有 2 条。搜索 `图册` 仅命中工作票，选择无样例月份应显示空列表。
2. 打开 `S1-W-20261126`，依次查看 `/S1-W-20261126/attachments/S1-W-20261126-PDF/pages/1` 和 `/pages/2` 对应的档案摘要、附件索引。下载整份文件并核对两页内容。对操作票 `S1-O-20261118` 重复此步骤。
3. 将工作票路径中的附件 ID 换成操作票的 ID，或请求第 3 页，应返回 404。运行员请求 S2 返回 403。管理者在 S2 请求 S1 的条目、预览或下载均返回 404。
4. 查询 `?startDate=2026-10-26&endDate=2026-11-12` 得到 3 条。追加 `&status=voided` 后剩 2 条，导出清单应逐行对应。用 CSV 编号 `S1-O-20261112` 在“编号回查”跨月定位档案，切换 PDF 和文字、缩放及翻页，下载应为两页。返回清单保留筛选，回看时按编号重新读取详情。
