# 电力云平台 · 故障知识与共享

本地演示使用虚构站点、设备和案例。知识中心只显示本站已共享案例。共享管理列出本站归档缺陷和独立虚构案例，未共享的条目可在此查阅。发布与取消都只改变本站的可见性，保留原工单与处理结果。

## 数据与权限

- 主服务将 `knowledge` 注册到 `modules.REGISTRY`，同时加载 `defects`。连接使用 `sqlite3.Row`，主服务控制事务。模块提供 `initialize(db)` 和 `handle(db, method, sid, tail, query, role, body)`。
- 只读复用 `defects` 的本站报缺类别、`defects_records` 的归档记录和 `defects_history` 中对应归档版本的时间。类别清单当前全部可用，展示启用状态及虚构消缺时限。类别维护、超时告警和照片不在本模块内。
- `knowledge_examples` 独立保存初始案例，S1 三条、S2 两条，初始均已共享。它们不进入工单统计。`knowledge_shares` 以站点和案例编号为联合主键，保留共享状态、共享版本及最近变更时间。重新初始化不会恢复已取消的共享。
- `X-Demo-Role` 仅用于本地模拟。运行员 `operator` 可在 S1 查询、共享及取消。审核员 `reviewer` 只读 S1，管理者 `manager` 可分站查询 S1、S2，只读。站点只取自请求路径，禁止跨站共享。

## 接口

下列相对路径以 `/api/stations/{sid}/knowledge` 为根。成功直接返回 JSON。

| 方法 | 相对路径 | 结果 |
| --- | --- | --- |
| GET | `/categories` | 本站类别数组，支持 `deviceId`、`deviceType`、类别名 `keyword` |
| GET | 根路径 | 已共享案例数组 |
| GET | `/{id}` | 已共享案例详情，取消后返回 404 |
| GET | `/shares` | 本站共享管理数组，额外支持 `shared=true` 或 `shared=false` |
| GET | `/shares/{id}` | 共享管理详情，含未共享记录 |
| POST | `/shares` | 单条或批量变更，返回最新共享版本 |

两种案例列表按归档时间倒序、编号升序排列。均支持 `deviceType`、`categoryId`、`month`（东八区报缺月份，格式 `YYYY-MM`，默认不限月）和 `keyword`。关键词按字面匹配设备名、设备类型、故障类别名、位置、故障描述或处理结果。各条件取交集。中文参数请用 URL 编码，无需筛选时省略参数。详情和写入不接收查询参数。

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
    "deviceId": "S1-D1",
    "deviceType": "逆变器",
    "deviceName": "逆变器 01",
    "categoryId": "INV-COMM",
    "categoryName": "通信中断",
    "location": "方阵一区",
    "description": "虚构样例 · 监测曲线出现空段，通信状态短时中断。",
    "result": "补录缺失数据后，连续两个采集周期数据完整。",
    "reportedAt": "2026-11-06T08:15:00+08:00",
    "archivedAt": "2026-11-06T09:40:00+08:00",
    "elapsedSeconds": 5100,
    "shared": true,
    "version": 1,
    "changedAt": "2026-11-06T09:40:00+08:00"
  }
]
```

`source` 取 `example`（独立虚构案例）或 `defect`（归档工单，`id` 沿用缺陷编号）。`elapsedSeconds` 表示报缺至归档的秒数，缺少时间或时间倒置时为 `null`。源工单没有实际恢复时刻，因此不能用它计算停机时长。未共享过的工单初始 `shared=false`、`version=0`、`changedAt=null`。

### 变更示例

运行员向 `POST /api/stations/S1/knowledge/shares` 发送 JSON，`shared` 为目标布尔值。`items` 含 1 至 100 个不重复的编号及整数共享版本，均从 `/shares` 取值。工单本身有独立版本。

先取消两条虚构案例的共享。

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

在仓库根目录使用 Python 3.9 标准库运行独立测试。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/knowledge -v
```

1. 在全新演示库查 `/categories` 和知识中心，核对上述虚构案例。按示例取消两条，确认 `/shares?shared=false` 可见且知识详情均为 404。批量重新共享，两条恢复。重复发送旧版本应返回 409。
2. 依照[缺陷消缺说明](../defects/README.md)在 S1 报缺、提交、审核归档。归档前不能共享，归档后只在共享管理出现。用 `/shares` 返回的编号和版本单条共享，按设备类型及类别查知识中心，核对位置、描述和处理结果。
3. 混入 `example-S2-D2` 取消 S1 案例应返回 404，复查原状态不变。以管理者分站查询，确认 S2 仍为初始条目。审核员或管理者写入应返回 403。
4. 在 S1 取消一条共享并重启同库服务，知识中心仍不可见，管理侧保留版本及变更时间。核对缺陷详情、时间线和统计未被共享操作修改。
