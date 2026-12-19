# 电力云平台 · 两票流程演练

仅供本机虚构演练，不构成作业许可。请只填写虚构主题和演练说明，不填写个人信息、签名或现场操作步骤。服务仅记录流程回执，不生成票证、指令或签章，不连接设备。实际岗位和电子签署需另行确认。演练归档独立保存，不进入两票档案或报表。

## 站内接口

以下路径相对 `/api/stations/{sid}/permit-drills`，均不带查询参数。运行员、审核员和管理者均可在授权站查阅。管理者只读。设备从同站 `GET /api/stations/{sid}/devices` 选择。

| 请求 | 返回 |
| --- | --- |
| GET 根路径 | `{stationId,notice,items}`，items 为下方完整记录数组，最近更新在前，无记录为 `[]` |
| GET `/{id}` | 单条完整记录 |
| POST 根路径 | 运行员填票送审，返回完整记录，初始版本 1 |
| POST `/{id}/actions` | 记录一次演练动作，返回更新后的完整记录 |

填票示例。票种 `work` 为工作票，`operation` 为操作票。

```json
{"requestId":"demo-fill-01","type":"work","deviceId":"S1-D1","title":"资料核对（虚构）","note":"首次演练"}
```

运行员收到的示例回执如下。界面应始终显示 `notice`，只按当前响应的 `allowedActions` 提供操作。每步保留当时的设备、标题和说明。

```json
{
  "id":"drill-0123456789abcdef0123456789abcdef",
  "stationId":"S1",
  "type":"work",
  "deviceId":"S1-D1",
  "title":"资料核对（虚构）",
  "status":"pending",
  "version":1,
  "createdAt":"2026-11-06T09:00:00+08:00",
  "updatedAt":"2026-11-06T09:00:00+08:00",
  "notice":"仅供本机虚构演练，不构成作业许可。",
  "allowedActions":[],
  "history":[
    {"version":1,"requestId":"demo-fill-01","action":"fill","status":"pending","role":"operator","actorId":null,"at":"2026-11-06T09:00:00+08:00","deviceId":"S1-D1","title":"资料核对（虚构）","note":"首次演练"}
  ]
}
```

审核退回、更正重送和审核通过分别向同一条记录的 `/{id}/actions` 发送以下 JSON。

```json
{"requestId":"demo-return-02","version":1,"action":"return","note":"请补充虚构主题"}
```
```json
{"requestId":"demo-resubmit-03","version":2,"action":"resubmit","deviceId":"S1-D2","title":"月度资料核对（虚构）","note":"已更正"}
```
```json
{"requestId":"demo-approve-04","version":3,"action":"approve"}
```

| 当前状态 | 执行角色 | action | 下一状态 |
| --- | --- | --- | --- |
| pending 待审 | reviewer | return 退回 | returned |
| returned 已退回 | operator | resubmit 更正重送 | pending |
| pending 待审 | reviewer | approve 审核通过 | approved |
| approved 已审核 | reviewer | issue 模拟签发 | issued |
| issued 已模拟签发 | reviewer | permit 模拟许可 | permitted |
| permitted 已模拟许可 | operator | execute 模拟执行 | executed |
| executed 已模拟执行 | operator | finish 终结 | finished |
| finished 已终结 | reviewer | archive 演练归档 | archived |

- 每次提交提供新的 `requestId`，1 至 128 位 ASCII 字母、数字、下划线或短横线。除填票外，须带当前正整数 `version` 和 `action`。填票和更正必须提供本站 `deviceId` 与 1 至 100 字 `title`。票种不可变。`note` 最多 500 字，退回必填，其余可省略。
- 同站同一身份、同一请求号与相同提交内容重试，返回该演练的当前记录，不重复流转。可按历史中的 `requestId` 核对原步骤。重用请求号改变内容或目标、版本过期、跳步或归档后再次流转均返回 409。收到冲突请重读核对。
- 身份由服务提供。演示模式按角色区分，`actorId` 为 null。账号模式使用稳定的 `actorId`，同一身份不得在同一演练兼任运行员和审核员。两模式不能接续对方的演练。请求体不接受操作者、状态或时间。
- 错误返回 `{"error":"说明"}`。格式错误 400，无权限 403，本站设备或演练不存在 404，不支持的方法 405，历史不完整 409。遇到资料异常请停止该演练并核对记录。

## 事务和恢复核对

`initialize(db)` 仅创建独立的 `permit_drill_records` 和 `permit_drill_steps`。统一站点入口负责校验授权和传入身份，主记录、逐步回执与公共操作记录由外层事务一起提交。回执按演练编号和版本定位，另按站点和请求号去重。列表、详情及变更前均核对历史，缺步时不推测补齐。

`check_restore(db)` 在恢复副本上只读核对站点、设备、票种、角色和身份分工、动作顺序、版本、服务时间、主记录与历史摘要，另查孤立回执。停用测试站保留历史。正常返回，异常抛出不含业务值的 409。摘要用于发现记录不一致，不能替代签署或证明真实身份。

在仓库根目录执行隔离自测。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest discover -s modules/permit_drills -v
```
