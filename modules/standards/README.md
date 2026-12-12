# 电力云平台 · 巡检标准与方案配置

仅供本地演示。站点、标准、设备及计划均为虚构样例，内容用于展示表单和版本关系，不可作为现场操作依据。

- 设备类型取自本站 `domain.devices(sid)`，方案编号和名称取自 `domain.plans(sid)`。生产工作计划在此处仅为演示名称。
- 每次保存向 `standards_versions` 追加一个版本。方案按顺序引用标准编号及具体版本。修订标准后方案继续显示已选版本，更新方案引用后才能在该方案预览中看到新版。
- 启停和执行周期只作用于演示配置与筛选。此模块仅读取既有 `tasks` 来统计执行数，不生成工单、不改变派单规则，也不回写已派、执行中或归档的任务。任务本身不包含这些配置快照。

## 接口

以下以 `/api/stations/S1/standards` 为前缀。请求头 `X-Demo-Role` 使用本地演示角色。运行员 `operator` 可在 S1 查询和维护，审核员 `reviewer` 只读 S1，管理者 `manager` 只读 S1、S2。请求体使用 JSON。查询参数均可省略，每个参数只接受单个非空值，筛选条件取交集。

| 方法与相对路径 | 说明 |
| --- | --- |
| GET 根路径 | 返回 `{stationId,deviceTypes,plans,items}`。可按 `q` 模糊匹配标准名或编号，按 `deviceType` 精确筛选设备类型，按 `planId` 选择关联方案。例 `?q=资料&deviceType=逆变器&planId=S1-P1`。标准列表展示各自最新版，用 `itemCount` 代替明细数组，按排序号、名称、编号升序。方案的 `bindings` 显示实际引用版本。 |
| POST 根路径 | 新增标准，返回含 `id` 的 V1 详情。可先创建空框架，也可用已有标准的字段和明细更名复制。 |
| GET /{id} | 返回标准详情。追加 `?version=1` 查看指定版本。 |
| PUT /{id} | 按当前 `version` 整体保存标准和有序明细，返回新版本详情。 |
| GET /{id}/history | 按版本降序返回标准快照数组，包含首次创建，保留各版本原有项目顺序。 |
| GET /plans | 返回 `{stationId,month,items}`。按 `q` 模糊匹配方案名或生产工作计划，按 `enabled=true` 或 `enabled=false` 筛选。可传 `month=2026-11` 限定统计月份，省略时统计所有月份。 |
| GET /plans/{planId} | 返回方案配置和 `standards` 数组，按引用顺序展开相应版本的标准详情。支持 `?version=1` 回看。 |
| PUT /plans/{planId} | 仅为本站已有方案保存演示配置，返回新版本配置。 |
| GET /plans/{planId}/history | 按版本降序返回配置快照数组，含每次保存的 `bindings`。用详情接口查看该版的展开内容。 |

每个版本保存 `stationId,id,version,role,at,reason`。初始数据的角色为 `seed`，变更角色为 `operator`，时间使用东八区。方案名称由站点方案目录实时提供。尚未配置的新方案默认版本 0、停用且历史为空。

## 标准维护示例

先向根路径 POST 下列虚构框架。名称在站内唯一，排序号为 0 到 9999 的整数。设备类型从列表的 `deviceTypes` 选取。

```json
{
  "name": "卡片资料专项核对（虚构）",
  "deviceType": "逆变器",
  "inspectionType": "专项巡检",
  "sortOrder": 30
}
```

使用创建响应的 `id` 向 `/{id}` PUT 下列正文。可一次增删、修改、重排多个巡视项目。已有记录必须传当前整数版本号、变更说明和完整的 `items`，以免遗漏字段时清空明细。

```json
{
  "name": "卡片资料专项核对（虚构）",
  "deviceType": "逆变器",
  "inspectionType": "专项巡检",
  "sortOrder": 30,
  "version": 1,
  "reason": "补充图例检查项",
  "items": [
    {
      "target": "设备卡片",
      "name": "图例一致性",
      "standard": "卡片与图例的标记一致",
      "method": "对照两份虚构样例",
      "inputType": "choice",
      "options": ["一致", "不一致"],
      "example": "一致"
    }
  ]
}
```

- 每个标准最多 30 项，顺序与数组一致。同一巡视对象的项目名称不能重复。`target`、`name`、`standard`、`method` 和 `inputType` 必填。标准名称、对象和项目名各限 80 字，巡检类型限 32 字，巡视标准、检查方法各限 300 字。
- `choice` 单选与 `multiChoice` 多选需 2 到 12 个不重复的非空选项，每个最多 32 字且不含顿号。`text` 文本和 `number` 数值不带选项或使用空数组。`example` 是可选字符串，最多 160 字，单选须匹配选项，多选用顿号分隔，数值使用十进制数字字符串。
- 变更说明限 200 字。文本使用单行，服务接受的 JSON 请求体上限为 65536 字节。

## 方案维护示例

在初始库对 `/plans/S1-P1` 执行 PUT。每个方案引用 1 到 12 个不同标准，每条引用指定本站已有且包含巡视项目的版本。周期可选每日、每周、每月、每季、每年。启用标志为布尔值。

```json
{
  "version": 1,
  "workPlan": "设备资料巡检（虚构）",
  "cycle": "每月",
  "enabled": false,
  "bindings": [{"id": "S1-STD1", "version": 1}],
  "reason": "调整演示周期与状态"
}
```

方案列表行包含 `id,name,stationId,version,workPlan,cycle,enabled,bindings,taskCount,executedCount`。统计按东八区派单月归属。`taskCount` 为派单总数，`executedCount` 为至少提交过一次的任务数，退回后重复提交只计一次。计数沿用原方案编号，不能据此认定某个历史任务执行了当前标准。

失败响应为 `{"error":"说明"}`。字段错误、无变化或无效筛选返回 400，无站点或维护权限返回 403，目标或引用版本不存在、对象归属其他站点返回 404，版本冲突返回 409。冲突后重新读取最新配置再决定如何调整。

## 验证

在仓库根目录使用 Python 3.9 标准库运行。用例使用内存库和临时数据库，HTTP 测试使用系统分配的回环端口。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/standards -v
```

1. 用独立演示库读取标准列表，筛选逆变器和 S1-P1。核对 `S1-STD1` 的 3 个项目。用 `manager` 在 S2 读取该编号应返回 404。
2. 依次执行框架创建和明细修订示例，回看 V1 空框架及 V2 项目。重复提交原 V1 请求应返回 409。把两个选项改为同一个值并用当前版本提交应返回 400，历史仍只有两条。
3. 使用[站点任务接口](../../services/api/README.md)为 S1-P1 派单并记录任务。修改方案引用为上一步的标准编号和版本 2，保存后比对方案的新旧详情。再次读取任务，原任务及历史应保持一致。
4. 以 `reviewer` 查阅方案历史并尝试修改，写请求应返回 403。重启同一演示库后核对最新版本和历史均保留。
