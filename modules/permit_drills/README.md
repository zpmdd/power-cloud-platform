# 电力云平台 · 两票流程演练

仅供本机虚构演练，不构成作业许可。请只填写虚构主题和演练说明，不填写个人信息、签名或现场操作步骤。服务仅记录流程回执，不生成票证、指令或签章，不连接设备。实际岗位和电子签署需另行确认。演练归档独立保存，不进入两票档案或报表。

## 站内接口

以下路径相对 `/api/stations/{sid}/permit-drills`。运行员、审核员和管理者均可在授权站查阅。管理者只读。设备从同站 `GET /api/stations/{sid}/devices` 选择。下表四个原接口均不带查询参数。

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

## 只读流转回查和 CSV

三类角色在授权站均可调用下列 GET。仅核对本站虚构演练，界面请保留 `notice`。回查仅列岗位，省略身份编号、请求号及可操作项。

1. `GET /receipts?type=work&status=returned&deviceId=S1-D1`。可选条件为 `id`（完整演练记录号）、`type`（票种）、`status`（上表当前状态代码）、`deviceId`（本站当前设备编号）。各项精确匹配，多项取交集。不限时省略该参数。更正前的设备可在该票的历史中核对。
2. `GET /receipts/export?type=work&status=returned&deviceId=S1-D1&snapshot=<列表返回值>`。沿用列表的站点和全部条件，额外必传单个 `snapshot`。CSV 按列表顺序逐步输出，含 UTF-8 BOM。下载文件名为 `电力云平台-两票虚构演练回执-{sid}-{snapshot前12位}.csv`。短标识仅供与回查页显示的文件名比对，下载仍校验完整快照和文件摘要。空结果仍可下载带声明的表头。

列表响应示例如下，快照为虚构占位值，下载时须取实际响应的 64 位小写十六进制串。`csvSha256` 为当前筛选结果对应的 CSV 原始字节摘要，包含 UTF-8 BOM。保存前同时核对下载响应的 `Content-Digest` 和列表中的 `csvSha256`，以便识别与旧摘要同时误送的旧文件。

```json
{
  "stationId":"S1",
  "notice":"电力云平台 · 仅供本机虚构演练，不构成作业许可。",
  "filters":{"type":"work","status":"returned","deviceId":"S1-D1"},
  "recordCount":1,
  "stepCount":2,
  "csvSha256":"c8a1b6680557eea17c977da7f50dda8daea315bc84b64223bd0f0dd1bff090aa",
  "snapshot":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "items":[{
    "stationId":"S1","id":"drill-0123456789abcdef0123456789abcdef",
    "type":"work","status":"returned","version":2,"deviceId":"S1-D1","title":"资料核对（虚构）",
    "createdAt":"2026-11-06T09:00:00+08:00","updatedAt":"2026-11-06T09:01:00+08:00",
    "history":[
      {"version":1,"action":"fill","status":"pending","role":"operator","at":"2026-11-06T09:00:00+08:00","deviceId":"S1-D1","title":"资料核对（虚构）","note":"首次演练"},
      {"version":2,"action":"return","status":"returned","role":"reviewer","at":"2026-11-06T09:01:00+08:00","deviceId":"S1-D1","title":"资料核对（虚构）","note":"请补充虚构主题"}
    ],
    "corrections":[{
      "before":{"version":1,"action":"fill","status":"pending","role":"operator","at":"2026-11-06T09:00:00+08:00","deviceId":"S1-D1","title":"资料核对（虚构）","note":"首次演练"},
      "returned":{"version":2,"action":"return","status":"returned","role":"reviewer","at":"2026-11-06T09:01:00+08:00","deviceId":"S1-D1","title":"资料核对（虚构）","note":"请补充虚构主题"},
      "after":null
    }]
  }]
}
```

- `items` 最近更新在前。每票 `history` 按版本升序，`corrections` 按退回先后列出每轮原送审、退回和更正重送三步。未退回为 `[]`。每轮 `before` 取紧邻的填票或上轮重送，`returned.note` 是本轮退回原因，`after` 是紧随的重送步骤，尚未重送为 `null`。时间取原回执的服务时间。
- 每步一行，退回行同时列出更正前后版本、岗位、时间、设备、主题和说明，标明已重送或待重送。表格公式前缀加单引号，仅影响 CSV。每行均标注平台及演练声明。
- 两接口每次最多 200 张、合计 1,000 步，CSV 含表头和 BOM 最多 2 MiB。过限返回 413，请缩小范围，不截断。未知、重复、空白或非法参数、缺少下载快照返回 400，无站点权限 403，非本站设备 404。更换站点、条件或命中记录发生变化时，旧快照返回 409，请重新查询。历史不完整同样返回 409。

上例 CSV 节选。退回原因保留在本步的说明列，待重送时更正后各列为空。

```csv
演练声明,演练动作,版本,岗位,说明,更正情况,更正前版本,更正前说明,更正后版本,更正后说明
电力云平台 · 仅供本机虚构演练，不构成作业许可。,填票送审,1,运行员,首次演练,,,,,
电力云平台 · 仅供本机虚构演练，不构成作业许可。,审核退回,2,审核员,请补充虚构主题,待重送,1,首次演练,,
```

## 事务和恢复核对

`initialize(db)` 仅创建独立的 `permit_drill_records` 和 `permit_drill_steps`。统一站点入口负责校验授权和传入身份，主记录、逐步回执与公共操作记录由外层事务一起提交。回执按演练编号和版本定位，另按站点和请求号去重。列表、详情及变更前均核对历史，缺步时不推测补齐。

`check_restore(db)` 在恢复副本上只读核对站点、设备、票种、角色和身份分工、动作顺序、版本、服务时间、主记录与历史摘要，另查孤立回执。停用测试站保留历史。正常返回，异常抛出不含业务值的 409。摘要用于发现记录不一致，不能替代签署或证明真实身份。

在仓库根目录执行隔离自测。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest discover -s modules/permit_drills -v
```
