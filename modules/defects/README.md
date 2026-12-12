# 电力云平台 · 缺陷消缺

本机演示使用虚构站点、设备、类别、时限和缺陷记录。设备取自同站的 `GET /api/stations/{sid}/devices`。报缺保留当时的设备名称和类型，消缺归档不会改变设备清单中的告警状态。初次建库为每台虚构告警设备生成一条待消缺记录，重复初始化保留进度。

## 前端接口

以下路径以 `/api/stations/{sid}/defects` 为根。演示模式通过请求头 `X-Demo-Role` 模拟角色，账号模式沿用服务登录后的身份与授权站点。运行员 `operator` 和审核员 `reviewer` 仅访问 S1，管理人员 `manager` 只读 S1、S2。账号模式还需满足该身份的站点限制。写请求发送 JSON，成功直接返回对象或数组。

| 方法 | 相对路径 | 成功结果 |
| --- | --- | --- |
| GET | `/categories` | 可报缺类别数组，可按 `deviceId`、`deviceType`、类别名 `keyword` 筛选 |
| GET | `/categories/manage` | 全部类别，含停用项，支持上述条件和 `enabled=true` 或 `enabled=false` |
| POST | `/categories` | 运行员新增类别，返回当前类别 |
| PUT | `/categories/{id}` | 运行员修改名称、时限或启用状态，返回新版本 |
| GET | `/categories/{id}/history` | 该类别各版本的完整快照，按版本升序 |
| GET | 根路径 | 缺陷数组，后报的排在前面，省略 `history` |
| GET | `/{id}` | 单条缺陷，含 `history` |
| GET | `/{id}/history` | 时间线数组，按版本升序 |
| GET | `/stats` | 当前筛选范围内的条数和分组统计 |
| POST | 根路径 | 运行员报缺，返回含时间线的详情 |
| POST | `/{id}/actions` | 提交处理结果、退回或归档，返回含时间线的最新详情 |

列表和统计共用可选参数 `deviceId`、`deviceType`、`categoryId`、`level`、`status`、`month`、`keyword`、`shutdown`、`elapsed`，多个条件同时满足才匹配。未选的参数请省略，空值和同名重复参数返回 400。月份用东八区报缺时间的 `YYYY-MM`，省略时查询所有月份。关键词按字面查找设备名称、缺陷描述、工单保存的类别名称或位置。待审列表用 `?status=submitted`。

### 维护站内分类

1. 用 `GET /categories/manage` 查看全部类别。用 `POST /categories` 发送 `{"deviceType":"逆变器","name":"虚构采集延迟","limitHours":6}`。响应示例为 `{"id":"example","deviceType":"逆变器","name":"虚构采集延迟","limitHours":6,"enabled":true,"version":1}`。后续用服务实际返回的 ID。
2. 选用新类别报缺一次。用 `PUT /categories/{id}` 发送 `{"name":"虚构采集异常","limitHours":8,"enabled":false,"version":1,"reason":"虚构类别合并"}`，返回同一 ID 的第 2 版。此时 `GET /categories` 中不应出现该类别，再用它报缺返回 409。已报工单仍显示原类别名，可正常提交、退回及归档。
3. 以版本 2 再次修改，设置 `enabled=true` 并填写原因。随后新工单使用新名称。用 `GET /categories/{id}/history` 查看三个快照。每条含管理列表的六个字段，另有动作 `action`、原因 `reason`、角色 `role` 和时间 `at`。初始虚构类别为 `seed`、`system`，新增和调整分别是 `create`、`update`，角色为 `operator`。

新增与修改请求的示例字段均为必填。设备类型来自本站设备，创建后不可更换。类别名去首尾空白后为 1 至 80 字符，同站同类型下不区分大小写，停用项也占用名称。消缺时限为 1 至 8760 的整数小时。启用状态须为布尔值。变更原因去首尾空白后为 1 至 1000 字符。无实际变更返回 400，重名或版本过期返回 409。查询历史工单请按稳定的 `categoryId` 筛选。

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
  "reportedAt": "2026-11-17T10:30:00+08:00",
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
      "note": "虚构样例 · 通信告警"
    }
  ]
}
```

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
  "averageElapsedSeconds": 900
}
```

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

`elapsedSeconds` 是报缺至归档的流程用时，含审核及退回重报时间。仅取同站同工单当前归档版本的归档时间 `archivedAt` 与 `reportedAt` 的差，按整秒计。未归档、时间缺失或无效、先后顺序错误时返回 `null`，实际 0 秒保留。不要将流程用时当作停机时长。`elapsed=known` 可查看参与计算平均值的工单。`averageElapsedSeconds` 四舍五入至秒，没有有效样本时为 `null`。

错误响应为 `{"error":"说明"}`。无效字段或类型返回 400，角色或站点越权返回 403，当前站点无对应对象返回 404。重复提交旧版本或对已归档缺陷操作返回 409，请重新读取详情。失败的操作不追加时间线。

## 独立测试

使用 Python 3.9 标准库，在仓库根目录运行以下命令。独立测试通过内存库和临时库验证跨站隔离、分类版本、停用后的历史工单、统计下钻、时间边界、回滚、重启与并发修改，无需启动 HTTP 服务。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/defects -v
```

HTTP 服务通过 `modules.REGISTRY` 注册 `defects` 后调用 `initialize(db)`，再将站内请求交给 `handle(db, method, sid, tail, query, role, body)`。连接使用 `sqlite3.Row`，站点鉴权和写事务由服务统一处理。旧库初始化时新增 `defects_category_versions`，按站点、类别和版本保存快照，既有工单表和时间线表无需迁移。内置 `CATEGORIES` 仍供虚构样例初始化使用。
