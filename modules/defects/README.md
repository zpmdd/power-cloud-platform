# 电力云平台 · 缺陷消缺

本机演示使用虚构站点、设备、类别、时限和缺陷记录。设备取自同站的 `GET /api/stations/{sid}/devices`。报缺保留当时的设备名称和类型，消缺归档不会改变设备清单中的告警状态。初次建库为每台虚构告警设备生成一条待消缺记录，重复初始化保留进度。

## 前端接口

以下路径以 `/api/stations/{sid}/defects` 为根。请求头 `X-Demo-Role` 仅模拟本机角色。操作员 `operator` 和审核员 `reviewer` 仅访问 S1，管理人员 `manager` 可查询 S1、S2，只读。写请求发送 JSON，成功直接返回对象或数组。

| 方法 | 相对路径 | 成功结果 |
| --- | --- | --- |
| GET | `/categories` | 类别数组，可按 `deviceId`、`deviceType`、类别名 `keyword` 筛选 |
| GET | 根路径 | 缺陷数组，后报的排在前面，省略 `history` |
| GET | `/{id}` | 单条缺陷，含 `history` |
| GET | `/{id}/history` | 时间线数组，按版本升序 |
| GET | `/stats` | 当前筛选范围内的条数和分组统计 |
| POST | 根路径 | 操作员报缺，返回含时间线的详情 |
| POST | `/{id}/actions` | 提交处理结果、退回或归档，返回含时间线的最新详情 |

列表和统计共用可选参数 `deviceId`、`deviceType`、`categoryId`、`level`、`status`、`month`、`keyword`，多个条件同时满足才匹配。未选的参数请省略，空值和同名重复参数返回 400。月份用东八区报缺时间的 `YYYY-MM`，省略时查询所有月份。关键词按字面查找设备名称、缺陷描述、类别名称或位置。待审列表用 `?status=submitted`。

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
- 对照根路径和 `/stats`，均带 `?deviceId=S1-D1`。上述新库示例归档后统计如下。每条按当前状态计一次，`open` 等于未归档条数。状态包含零值，类别和设备类型只列出有记录的分组。

```json
{
  "stationId": "S1",
  "total": 1,
  "open": 0,
  "byStatus": {"reported": 0, "submitted": 0, "returned": 0, "archived": 1},
  "byCategory": {"INV-COMM": 1},
  "byDeviceType": {"逆变器": 1}
}
```

错误响应为 `{"error":"说明"}`。无效字段或类型返回 400，角色或站点越权返回 403，当前站点无对应对象返回 404。重复提交旧版本或对已归档缺陷操作返回 409，请重新读取详情。失败的操作不追加时间线。

## 独立测试

使用 Python 3.9 标准库，在仓库根目录运行以下命令。独立测试通过内存库和临时库验证跨站隔离、回滚、重启与并发审核，无需启动 HTTP 服务。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/defects -v
```

HTTP 服务通过 `modules.REGISTRY` 注册 `defects` 后调用 `initialize(db)`，再将站内请求交给 `handle(db, method, sid, tail, query, role, body)`。连接使用 `sqlite3.Row`，站点鉴权和写事务由服务统一处理。
