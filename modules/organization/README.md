# 电力云平台 · 组织与授权

本地虚构样例。人员均为业务档案，没有登录身份。修改状态、分配角色、保存草案都只写本站的 `organization_state`。所有预览均标注 `applied: false`，不会改变请求角色、站点范围、应用导航、下载权或导出权。

## 接口

前缀为 `/api/stations/{sid}/organization`。沿用统一入口的站点限制、JSON 和事务。请求头 `X-Demo-Role` 使用 `operator`、`reviewer` 或 `manager`。后两者在本模块只读，可查看已保存的预览。仅 `operator` 能修改档案、试算及保存草案。主接口与两个 PUT 返回相同结构的快照，供前端整体替换。

| 方法和后缀 | 请求与响应 |
| --- | --- |
| GET 无后缀 | 本站快照，包含 stationId、fictional、applied、version、ownerDepartmentId、departments、users、roles、menus、baseline、draft、savedAt、preview |
| GET /departments | 部门数组。id、parentId、name、code、kind、enabled。按父子顺序排列，根的 parentId 为 null |
| GET /users | 档案数组。可传 departmentId，将主部门或兼职命中该部门及其下级的人员去重返回 |
| GET /users/{id} | id、name、enabled、primaryDepartmentId、otherDepartmentIds、roleIds |
| GET /roles 或 /roles/{id} | 角色数组或单项。id、code、name、scope、departmentIds、assignable、createdAt、permissions |
| GET /menus | 树形目录的有序节点数组。id、parentId、name、sort、component、actions。actions 为动作标识到中文名称的映射。可传 roleId，仅保留角色的动作和上级目录 |
| PUT /users/{id} | version、enabled 布尔值、roleIds 字符串数组。整体替换状态与角色分配。空数组撤销全部角色。停用角色可保留或撤销，不能新分配 |
| GET /preview | 返回本站已存草案的影响，无草案时使用样例基准 |
| POST /preview | 传版本和完整方案，试算后返回预览，不写库 |
| PUT /draft | 传版本和完整方案，覆盖本站唯一草案。仅保存，不发布 |

方案含三个字符串数组。departmentIds 选定直接授权部门，roleIds 选定允许纳入本站的业务角色，userIds 仅记录个人直授提议。空数组有效。baseline 是固定的虚构基准，draft、savedAt 首次保存前均为 null。时间含东八区偏移。version 是本站档案和草案共用的整数版本。保存后加一，预览后其他人修改了档案也会造成提交冲突。

错误返回 `{"error":"原因"}`。400 表示字段、停用对象、重复项或无变更等问题，403 表示模拟角色无权操作，404 表示站内对象或路径不存在，409 表示版本冲突，请重新读取快照并复核。

## 如何解读影响

- 预览用同一批当前档案分别计算基准与拟定方案。管理部门取运行一组。生产项目部的直接授权由其下级继承，主部门和兼职部门的有效授权来源取并集。停用部门不参与。
- 数据范围 ALL、SUBTREE、SELF、CUSTOM 分别代表全部、本级及以下、本级、指定部门。逐角色检查管理部门是否在范围内，再与角色限站名单、部门授权取交集。只有匹配角色的站点动作才会合并。组织管理动作单列在菜单查询中。停用人员不产生站点动作。
- 角色限站和个人提议是样例设计。个人直授规则待确认，勾选只标记 pending，不计入动作。仅比较站点动作的变化，来源变化但动作相同计入 unchanged。
- 预览含 stationId、version、applied、departmentSources（各部门的直接和继承来源编号）、counts（added、removed、changed、unchanged 人数）、users。每人含 userId、pending、change、addedPermissions、removedPermissions、before 和 after。前后两项各含 sourceIds、roleIds、permissions 与未命中的 reason。

## 复验

在仓库根目录使用 Python 3.9 标准库运行下列命令。HTTP 测试在测试进程内挂载模块，使用随机回环端口与独立临时库。

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s modules/organization -v
```

在统一入口注册模块并初始化全新样例库后，以运行员读取 `GET /api/stations/S1/organization`，确认 version 为 1。以下两次请求传入相同的 JSON。

```json
{
  "version": 1,
  "departmentIds": ["S1-PRD", "S1-DATA"],
  "roleIds": ["S1-R-OPS", "S1-R-LEAD", "S1-R-VIEW", "S1-R-REVIEW", "S1-R-ASSET", "S1-R-LEGACY"],
  "userIds": ["S1-U07"]
}
```

1. 对 `/preview` 发 POST。试算中小岚拟新增本站动作，小禾拟减少日报和月报导出但仍能查看。小宁已停用，个人提议待确认。再次读取快照，draft 仍为 null。
2. 对 `/draft` 发 PUT。保存后版本为 2，重新读取及重复初始化后仍可见草案。重复提交版本 1 应返回 409。
3. 对 `/users/S1-U01` 发 PUT，传 `{"version":2,"enabled":false,"roleIds":["S1-R-OPS"]}`。预览按停用后的档案重算，版本为 3。换为管理者写入应返回 403。
4. 运行员读取 S2 仍返回 403。管理者可以读取 S2，其独立草案仍为 null。真实身份接入、跨站统一人员库、目录编辑和正式授权发布均不在本模块内。
