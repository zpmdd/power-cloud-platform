# 电力云平台 · PAD 终端台账

后台按电站维护虚构的终端档案和人员绑定。台账状态不表示设备在线，也不会控制实机、分配现场任务或更改 PAD 作业权限。

## 业务要求与本机演示约定

- 终端资产管理要求名称、编号和任务类型必填，编号在系统内唯一。只有启用的终端可绑定人员，停用时自动解绑。
- 本机以当前业务库为系统边界。新增、维护均去掉编号首尾空白并转为大写，所有站点和启停状态一并判重。编号不可用时统一提示更换，不告知冲突档案、所属电站或人员。
- 仅空表填入虚构样例。升级时不删除、合并或自动重编旧档案。数据库触发器阻止新增重号。既有重号以 `codeConflict: true` 提示，仍可查看、导出、停用或解绑。请在维护中为本站档案换用唯一编号，再启用或绑定。保留原档案 ID 和历史，冲突解除后重新读取即可更新提示。
- 本机按每台同时一人演示。候选人员由本站独立生成，均为虚构样例。换绑时前一段绑定与新绑定共用变更时间和版本。停用、主动解绑只结束有效绑定，重新启用不会恢复旧绑定。所有变更使用路由提供的同一写事务。

## 本地接口

统一站点路由挂载 `terminals`，初始化时调用 `initialize(db)`。事务由路由层管理。下列路径以 `/api/stations/{stationId}/terminals` 为前缀。站点取自路径，禁止在档案中指定或更换站点。

沿用统一入口的角色与站点范围。运行员 `operator` 在 S1 可维护台账和绑定。审核员 `reviewer` 在 S1、管理者 `manager` 在 S1 和 S2 可查阅和导出。启用独立身份模式时，由入口进一步限制可访问站点。

| 请求 | 参数或请求体 | 成功响应 |
| --- | --- | --- |
| GET 根路径 | 可选 `code`、`name`、`taskType`、`status` | 档案摘要数组，按最近更新、编号排列 |
| GET 根路径加 `includeSnapshot=1` | 可选相同的四项筛选 | 返回 `{stationId,items,snapshot}`，其中 `items` 与原摘要数组一致 |
| GET `/export` | 列表的四项筛选及可选的 `snapshot` | 当前筛选结果的 CSV，无匹配时仅含表头 |
| GET `/people` | 无 | 本站虚构人员数组，每项含 `id` 和 `name` |
| GET `/{id}` | 本站档案 ID | 档案详情 |
| POST 根路径 | `code`、`name`、`taskType` 和可选的 `note` | 默认停用的详情，版本从 1 开始 |
| PUT `/{id}` | 同新增，另需 `version` | 更新后的详情。省略备注保留原文，空串清空。状态不变 |
| PUT `/{id}/status` | `status`、`confirmed: true`、`version` | 确认启用或停用后的详情 |
| PUT `/{id}/binding` | `personId`、`confirmed: true`、`version` | 传本站人员 ID 绑定或换绑，显式传 `null` 解绑。返回更新后的详情 |

编号和名称按片段匹配，英文字母不区分大小写，百分号和下划线按字面匹配。任务类型取 `production`（生产任务）或 `inspection`（巡检任务），状态取 `enabled`（启用）或 `disabled`（停用）。各项条件同时生效，未筛选的参数应省略。编号限 1 至 40 个英文字母、数字、点、下划线或短横线，以字母或数字开头。名称为 1 至 60 个可显示字符，备注为可选单行文字，最多 200 字。

执行 `GET /api/stations/S1/terminals?code=pad-03&taskType=inspection&status=disabled` 可查到虚构初始档案。详情示例如下，列表摘要省略 `note`、`createdAt` 和 `bindingHistory`。

```json
{
  "id": "S1-T3",
  "stationId": "S1",
  "code": "S1-PAD-03",
  "name": "备用巡检终端（虚构）",
  "taskType": "inspection",
  "status": "disabled",
  "codeConflict": false,
  "boundPerson": null,
  "bindingHistory": [],
  "note": "",
  "version": 1,
  "createdAt": "2026-11-01T08:00:00+08:00",
  "updatedAt": "2026-11-01T08:00:00+08:00"
}
```

`boundPerson` 为当前人员的 `{id,name}` 或 `null`。绑定历史按起始版本倒序返回，包含人员快照 `personId/personName`、开始时间与版本 `boundAt/boundVersion`、结束时间与版本 `endedAt/endVersion` 及原因 `endReason`。有效绑定的结束字段为空。结束原因包括换绑 `replaced`、主动解绑 `unbound` 和停用解绑 `disabled`。

导出为带 BOM 的 UTF-8 CSV。用 CSV 引号处理逗号和双引号，容易被表格解析为公式或数字的编号、名称加单引号文本前缀，档案原值不变。导出不包含备注、人员和绑定历史。

### 按清单版本下载

1. 在列表查询中增加 `includeSnapshot=1`，保存返回的 `snapshot`。省略开关或传 `0` 仍返回原数组。开关只用于列表。
2. 请求 `/export` 时保持同一电站和筛选条件，把列表开关换成 `snapshot` 参数。快照为 64 位小写十六进制字符串，核对电站、去掉首尾空白的筛选值和按顺序返回的完整摘要，包含档案 ID、版本、当前绑定和历史重号标记。每次下载均重新核对权限，在原读事务内校验并导出同一份列表。旧请求省略快照时仍按当前数据下载。
3. 空值、格式错误或重复传入快照返回 400。查询范围或清单发生变化返回 409，需刷新核对后再次点击下载。改名再改回、同名换号、人员换绑等操作都可能使旧快照失效。

失败返回 `{"error":"原因"}`。无效参数、重复编号或未经确认的启停及绑定返回 400，无权访问返回 403，站内找不到对象返回 404。版本过期、状态不允许或请求重复绑定返回 409，重新读取后再操作。

## 验证

在仓库根目录执行以下命令。单测使用 SQLite 内存库，HTTP 测试启动独立临时库和本机随机端口。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/terminals -v
```

1. 以运行员在 S1 新增虚构档案 `{"code":"DEMO-010","name":"备用终端（虚构）","taskType":"production"}`，用返回的 `id` 查看详情。
2. 用 `{"code":"DEMO-010","name":"值班终端（虚构）","taskType":"production","version":1}` 更新档案，应仍停用且版本变为 2。
3. 确认后向状态接口发送 `{"status":"enabled","confirmed":true,"version":2}`，应启用且版本变为 3。重复发送应返回 409。
4. 用 `?code=DEMO-010&status=enabled` 查询并导出，核对相同的编号和状态。切到管理者在 S2 查找 S1 档案 ID 应返回 404，切回 S1 尝试维护应返回 403。
5. 运行员使用 `/people` 返回的本站人员，向绑定接口发送 `{"personId":"S1-W1","confirmed":true,"version":3}`，再改为另一人并传版本 4 确认换绑。使用版本 5 停用，详情应显示两段已结束的绑定，当前人员为空。
