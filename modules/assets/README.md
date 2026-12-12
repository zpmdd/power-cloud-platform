# 电力云平台 · 设备台账

站点、厂家、设备、部件与示意图点位全部为虚构样例。设备编号、名称、类型、型号、状态和附件沿用同站的 `devices(sid)`。站内示意图只接受宽高比例，不接入地理坐标、地图或定位服务。

## 接入

基址为 `/api/stations/{sid}/assets`。按本地 API 约定传 `X-Demo-Role`。operator 可在 S1 查询和标注，reviewer 仅查询 S1，manager 仅查询 S1、S2。演示角色只用于本机验证。成功直接返回 JSON，失败返回 `{"error":"说明"}`。

|方法和相对路径|返回内容|
|---|---|
|GET 基址|设备数组，字段见下方示例|
|GET `/{deviceId}`|单台设备详情，在列表字段上增加 `components` 部件数组|
|GET `/areas`|根节点为本站的树。节点含 `id, name, parentId, children, deviceIds, deviceCount`。根 ID 即站点 ID，父 ID 为空值。直属设备在 `deviceIds`，`deviceCount` 包含所有下级|
|GET `/types`|分类数组，每项含 `type, models, deviceCount`。`models` 为型号字符串数组|
|GET `/models`，GET `/models/{model}`|型号数组或单个型号，含 `model, type, manufacturer, deviceCount, deviceIds`|
|GET `/components`，GET `/components/{componentId}`|部件数组或单个部件，含 `id, stationId, deviceId, name, model, serialNumber`|
|GET `/stats`|筛选后的设备与部件数量，字段见下方示例|
|PUT `/{deviceId}/position`|修改示意图位置或锁定状态，返回更新后的完整设备详情|

设备列表、分类、型号列表、统计共用以下可选参数。多个条件同时生效。每项只能传一次，省略未选条件，参数去除首尾空格后长度为 1 到 100。中文请用 `URLSearchParams` 等进行编码。

- `areaId` 包含选中区域及下级。设备的 `areaPath` 依次列出站点、各级区域 ID。
- `type`、`model`、`manufacturer` 精确匹配。`status` 为 `normal` 或 `warning`，`marked` 和 `locked` 为 `true` 或 `false`。
- `q` 在设备编号、名称、类型、型号、厂家和直属区域名称中做子串匹配，忽略大小写。
- 部件列表单独支持 `deviceId`、`areaId` 和 `q`，关键词检索部件名称、型号、序列号、部件和设备编号。

## 查询示例

新建样例库中，`GET /api/stations/S1/assets?areaId=S1-A1&status=warning` 返回一条设备。

```json
[{
  "id": "S1-D3", "stationId": "S1", "name": "逆变器 03",
  "type": "逆变器", "model": "DEMO-03", "manufacturer": "示例电气甲（虚构）",
  "status": "warning", "attachmentId": "S1-F3", "componentCount": 2,
  "areaId": "S1-A12", "areaName": "二号方阵", "areaPath": ["S1", "S1-A1", "S1-A12"],
  "marked": true, "locked": false, "position": {"x": 0.16, "y": 0.58},
  "version": 1, "updatedAt": null
}]
```

`GET /api/stations/S1/assets/stats?areaId=S1-A1&status=warning` 使用相同条件。`capacityMW` 始终表示全站容量，`byArea` 按直属区域汇总，每台设备只计一次。无匹配时数量为零，`byStatus` 保留两个状态，其余分组为空对象。

```json
{
  "stationId": "S1", "capacityMW": 48, "total": 1, "componentCount": 2,
  "marked": 1, "unmarked": 0, "locked": 0,
  "byStatus": {"normal": 0, "warning": 1}, "byArea": {"S1-A12": 1},
  "byType": {"逆变器": 1}, "byModel": {"DEMO-03": 1}
}
```

## 标注与锁定

所有区域共用一张站内示意图，左上角为原点，向右、向下为正。将相对示意图左上角的水平、垂直偏移量分别除以示意图宽、高得到 `x, y`。两者必须同时提供，均为闭区间 [0, 1] 内的数字，或同时为 `null` 以清除标注。未标注时 `position` 为 `null`，不能锁定。移动图标不改变区域归属。

以下为新建样例库中连续发送到 `PUT /api/stations/S1/assets/S1-D7/position` 的 JSON 请求。实际使用须读取上次响应中的整数 `version`。

|操作|请求体|
|---|---|
|标注，可同时锁定| `{"x":0.72,"y":0.65,"version":1,"locked":true}` |
|单独解锁| `{"version":2,"locked":false}` |
|移动| `{"x":0.61,"y":0.85,"version":3}` |
|清除| `{"x":null,"y":null,"version":4}` |

已标注设备可单独提交 `locked` 和 `version` 锁定或解锁。锁定后必须先独立解锁才可移动或清除。每次成功版本加一，`updatedAt` 从初始的 `null` 变为东八区 ISO 8601 时间。参数错误返回 400，无权限返回 403，本站找不到对象返回 404。版本过期或点位已锁定时移动、清除返回 409，需刷新详情后再操作。

## 验收

在仓库根目录运行 `PYTHONPATH=services/api:. python3 -m unittest discover -s modules/assets -v`。测试使用独立 SQLite 内存库，依赖 Python 3.9 标准库。服务注册后可用新建演示库复核。

1. 查询 S1 的树、分类、型号和统计，应有 8 台设备、5 类、8 个型号、16 个部件、6 个标注。发电区含两个方阵，共 4 台逆变器。
2. 按查询示例找到 S1-D3，核对设备详情的部件与 `/components?deviceId=S1-D3` 相同，型号 `/models/DEMO-03` 的设备列表含 S1-D3。
3. 按表标注并锁定 S1-D7，确认标注总数为 7。重试旧版本、在锁定状态下移动，均应返回 409。解锁并移动，重启服务后确认位置保留，再清除点位。
4. 用 manager 查询 S2，告警设备应为 S2-D5。查询 S2 下的 S1-D3 应返回 404。用 operator 访问 S2、用 manager 或 reviewer 修改 S1 点位，均应返回 403。
