# 电力云平台 · 站点演示档案

仅使用虚构资料。站点标识、站名和装机容量取自 `domain.STATIONS`，设备数按 `domain.devices(sid)` 实时统计。能源类型、项目部、业主和开工、并网、投产日期为只读样例。业主别名仅在本站档案中使用。

服务入口先取角色和账号授权的交集。运行员可维护授权站点的档案，审核员和管理者只读。启用或停用只改变演示档案状态，不影响站点访问、设备、生产业务或月报。暂不支持新增站点、修改主档或生效审批。

## 接口

先用 `GET /api/stations` 取得可见站点，再按列表逐站请求。下面的路径均相对 `/api/stations/{sid}/sites`。接口不接受查询参数。后台在授权结果内组合筛选关键词、档案状态和装机容量，月份只作用于日报。

| 方法与路径 | 返回 |
| --- | --- |
| GET 根路径 | 本站详情，含最新版本 |
| PUT 根路径 | 提交下列四个字段，返回保存后的完整详情 |
| GET `/history` | 本站所有版本，最新在前。每项包含 stationId、version、ownerAlias、description、status、role、at |
| POST 根路径 | 405，暂不支持新增站点 |

例如 `GET /api/stations/S1/sites` 的虚构响应如下。时间以实际初始化时刻为准。

```json
{
  "stationId": "S1", "name": "晴川光伏一站（虚构）", "capacityMW": 48, "deviceCount": 8,
  "energyType": "光伏", "project": "示例一部（虚构）", "owner": "示例能源甲方（虚构）",
  "constructionDate": "2023-04-12", "gridDate": "2023-11-06", "operationDate": "2023-12-01",
  "ownerAlias": "示例业主甲", "description": "集中式光伏发电示例，按月汇总发电量并跟踪站内巡检记录。",
  "status": "active", "version": 1, "role": "seed", "at": "2026-11-01T08:00:00+08:00"
}
```

运行员可向 `PUT /api/stations/S1/sites` 提交一次完整修改。

```json
{
  "version": 1, "ownerAlias": "示例甲方", "description": "本月核对虚构光伏电站日报。",
  "status": "inactive"
}
```

- `version` 传读取时的整数版本。成功后版本递增，旧版本保留。首次记录的 `role` 为 `seed`，后续记录角色和东八区时间，不记录账号信息。
- `ownerAlias` 为 1 至 40 字单行文本，`description` 为 1 至 500 字，可换行。均去掉首尾空白。`status` 为 `active`（启用）或 `inactive`（停用）。
- 非法或多余字段、内容未变更返回 400，越权返回 403，档案或资源不存在返回 404，版本冲突返回 409。更新冲突后重新读取并核对最新档案再保存。
- `initialize(db)` 仅创建 `sites_versions` 并补充初始版本。事务由服务入口管理，重复执行不覆盖既有版本。

## 验证

在仓库根目录运行 `PYTHONPATH=services/api:. python3 -m unittest discover -s modules/sites -v`。测试使用内存库、独立临时文件和随机本机端口。

1. 管理者查看两站，按项目部或业主搜索，按状态和装机筛选，清空条件后核对站数。更换月份核对发电量、导出和站月链接。
2. 运行员打开本站详情并保存虚构修改，从版本历史核对原值。停用档案后仍可查设备和月报，其他站点的档案应不变。
3. 两个窗口打开同一版本，先后保存，后保存的窗口应提示版本冲突。审核员及管理者只能查阅。账号模式仅显示账号获准的站点，隐藏演示大屏入口。
