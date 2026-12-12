# 电力云平台 · PAD 终端台账

后台按电站维护虚构的终端档案。启用、停用只改变登记状态，不表示设备在线，也不会控制实机、分配现场任务或更改 PAD 作业权限。

## 本地接口

统一站点路由挂载 `terminals`，初始化时调用 `initialize(db)`。事务由路由层管理。下列路径以 `/api/stations/{stationId}/terminals` 为前缀。站点取自路径，禁止在档案中指定或更换站点。

演示请求头 `X-Demo-Role` 沿用站点访问范围。运行员 `operator` 在 S1 可操作台账。审核员 `reviewer` 在 S1、管理者 `manager` 在 S1 和 S2 可以查询、查看详情和导出。演示角色仅用于本地联调。

| 请求 | 参数或请求体 | 成功响应 |
| --- | --- | --- |
| GET 根路径 | 可选 `code`、`name`、`taskType`、`status` | 档案摘要数组，按最近更新、编号排列 |
| GET `/export` | 与列表相同 | 当前筛选结果的 CSV，无匹配时仅含表头 |
| GET `/{id}` | 本站档案 ID | 档案详情 |
| POST 根路径 | `code`、`name`、`taskType` 和可选的 `note` | 默认停用的详情，版本从 1 开始 |
| PUT `/{id}` | 同新增，另需 `version` | 更新后的详情。省略备注保留原文，空串清空。状态不变 |
| PUT `/{id}/status` | `status`、`confirmed: true`、`version` | 确认启用或停用后的详情 |

编号和名称按片段匹配，英文字母不区分大小写，百分号和下划线按字面匹配。任务类型取 `production`（生产任务）或 `inspection`（巡检任务），状态取 `enabled`（启用）或 `disabled`（停用）。各项条件同时生效，未筛选的参数应省略。编号限 1 至 40 个英文字母、数字、点、下划线或短横线，以字母或数字开头，保存为大写，同一站内唯一。名称为 1 至 60 个可显示字符，备注为可选单行文字，最多 200 字。

执行 `GET /api/stations/S1/terminals?code=pad-03&taskType=inspection&status=disabled` 可查到虚构初始档案。详情示例如下，列表摘要省略 `note` 和 `createdAt`。

```json
{
  "id": "S1-T3",
  "stationId": "S1",
  "code": "S1-PAD-03",
  "name": "备用巡检终端（虚构）",
  "taskType": "inspection",
  "status": "disabled",
  "note": "",
  "version": 1,
  "createdAt": "2026-11-01T08:00:00+08:00",
  "updatedAt": "2026-11-01T08:00:00+08:00"
}
```

导出为带 BOM 的 UTF-8 CSV。用 CSV 引号处理逗号和双引号，容易被表格解析为公式或数字的编号、名称加单引号文本前缀，档案原值不变。导出不包含备注。

失败返回 `{"error":"原因"}`。无效参数、同站重复编号或未确认启停返回 400，无权访问返回 403，站内找不到对象返回 404。修订时版本不一致或请求切换至原状态返回 409，重新读取后再操作。

## 验证

在仓库根目录执行以下命令。单测使用 SQLite 内存库，HTTP 测试启动独立临时库和本机随机端口。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/terminals -v
```

1. 以运行员在 S1 新增虚构档案 `{"code":"DEMO-010","name":"备用终端（虚构）","taskType":"production"}`，用返回的 `id` 查看详情。
2. 用 `{"code":"DEMO-010","name":"值班终端（虚构）","taskType":"production","version":1}` 更新档案，应仍停用且版本变为 2。
3. 确认后向状态接口发送 `{"status":"enabled","confirmed":true,"version":2}`，应启用且版本变为 3。重复发送应返回 409。
4. 用 `?code=DEMO-010&status=enabled` 查询并导出，核对相同的编号和状态。切到管理者在 S2 查找 S1 档案 ID 应返回 404，切回 S1 尝试维护应返回 403。
