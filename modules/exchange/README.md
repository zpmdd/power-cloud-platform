# 站内采集、共享与监控（本机虚构演练）

所有例子均为虚构数据。只在当前业务库内演练，绝不向外投递、控制设备或修改原业务记录。根路径为 `/api/stations/{stationId}/exchange`。服务入口先核对身份和站点授权，本站运行员 `operator` 可读写，`reviewer`、`manager` 只读。请求体不带角色、操作者、`stationId`、服务器时间、投递地址或其他附加字段。不接受查询参数。

## 五类推送与延迟监控

新版用 `GET /overview`，返回下文总览的所有字段，增加 `delayThresholdSeconds: 300`、服务器当前时间 `serverTime` 和 `candidates` 数组。`messages`、`publications`、`inbox`、`alerts` 包含五类及旧记录。可独立读 `GET /overview/inbox`，其余数组也可按 `/overview/messages`、`/overview/subscriptions`、`/overview/publications`、`/overview/alerts` 读取。来源、订阅、发布、重试沿用原 POST 路径与参数。本站同来源五类共用消息号，换类不得复用原号。

`candidates` 每项只有 `kind,recordId,recordVersion,value`，取自本站实际存在的虚构业务记录。推送四类记录不依赖日报，候选为空时不可捏造编号。电量 `energy` 继续用 `days` 和设备等原选项。

| kind | recordId | recordVersion | value |
| --- | --- | --- | --- |
| station | 本站编号 | 站点档案版本 | 档案状态，如 active |
| device | 设备完整编号 | 模型分类绑定版本 | 绑定的分类编号 |
| defect | 缺陷单号 | 缺陷处理版本 | 当版状态，如 reported |
| inspection | 巡检工单号 | 工单版本 | 当版状态，如 assigned |

`POST /messages` 示例。四类使用总览候选和新的虚构流水号，电量沿用原请求加 `occurredAt`，可显式指定 `kind:"energy"`。实际发生时间须换成不晚于服务端当前时刻的东八区整秒时间。

```json
{"kind":"station","source":"meter-a","messageNo":"site-1","recordId":"S1","recordVersion":1,"value":"active","occurredAt":"2026-11-01T11:54:59+08:00"}
```

```json
{"kind":"device","source":"meter-a","messageNo":"unit-1","recordId":"S1-D1","recordVersion":1,"value":"S1-MC-INV-A","occurredAt":"2026-11-01T12:00:00+08:00"}
```

```json
{"kind":"energy","source":"meter-a","messageNo":"day-1","deviceId":"S1-D1","date":"2026-11-01","dailyVersion":1,"kwh":72,"occurredAt":"2026-11-01T12:00:00+08:00"}
```

首例在 12 点收到时的回执如下。四类同形，电量保留原有读数字段并增加同样的时间和类别字段。`version` 是消息本身版本，`recordVersion` 才是业务快照版本。

```json
{"stationId":"S1","id":"m-00000000000000000000000000000001","version":1,"kind":"station","source":"meter-a","messageNo":"site-1","recordId":"S1","recordVersion":1,"value":"active","expectedValue":"active","correctsId":null,"status":"accepted","reason":null,"occurredAt":"2026-11-01T11:54:59+08:00","receivedAt":"2026-11-01T12:00:00+08:00","delaySeconds":301,"delayed":true,"sequence":1,"at":"2026-11-01T12:00:00+08:00","role":"operator","actorId":null,"replayed":false}
```

- 只接受列出的字段，可另传 `correctsId`。新增时编号必须属于本站且版本为当前版。四类 `value` 必须完全等于服务端快照值，不匹配则返回 `rejected`、`value:null`、固定原因及当版 `expectedValue`，拒收原值只留摘要。纠正须用同来源、同类、同记录的新号和正确的当前版本与值。业务版本推进后，同请求重放按原快照核对。
- `at` 和 `receivedAt` 均取服务端接收时间。`occurredAt` 格式固定为 `YYYY-MM-DDTHH:mm:ss+08:00`。未来时间返回 400。虚构演练以超过 300 秒为迟到。已接收的迟到消息在 `alerts` 增加 `kind:"delay"`，其余字段与原告警相同，`subjectId` 指向该消息。后续第一条同站、同来源、同类且及时的已接收消息恢复该类未结延迟告警。先后按本站带时间消息的 `sequence` 判断。同秒也有顺序。拒收、重放、旧版无时间消息及其他来源或类别均不消除延迟告警。
- 原无时间电量请求及其回执保持原样。新版总览把它们标为 `kind:"energy"`，`receivedAt` 取原 `at`，`occurredAt,delaySeconds,delayed,sequence` 为 null。重放旧请求仍省略类别和时间。旧版 GET 只展示原无时间电量、相关发布和告警，订阅全站共享，避免旧端将其他消息解释为电量。

## 原版电量对接顺序

1. `GET /` 读取本站总览。用 `sources`、`subscribers` 和 `devices` 选择来源、收件箱和设备。用 `days` 提供的日期及版本关联本站已有日报，`days` 为空时不可采集。可选的 `defects` 按设备筛选，`tasks` 为本站巡检工单。无可选记录时传 null 或省略。工单选项形如 `{"id":"工单编号"}`。
2. `POST /messages` 接收一条样例。必须先检查 `status`，只有 `accepted` 可以发布。`rejected` 是已留存的拒收回执。以新消息号和 `correctsId` 指向本站未恢复拒收回执，来源、设备、日期、缺陷、巡检工单须和原样例一致。采用日报当前版本，成功接收后关闭对应告警。
3. `POST /subscriptions` 订阅一个来源到一个本地收件箱。用 `POST /publications` 发布一条已接收消息到同来源的订阅。选 `simulateFailure: true` 模拟失败，失败不进收件箱。
4. `POST /publications/{id}/retry` 提交当前版本和模拟开关，最多再试两次。成功只入箱一次，关闭原告警。耗尽仍保留告警及逐次记录。每次操作后重读总览，冲突时先刷新核对。
5. `GET /inbox` 单独查询成功入箱的发布数组，与总览 `inbox` 一致。发布含 `messageId`、`subscriptionId`，可用本站总览同号记录核对原文和订阅方。`GET /messages`、`GET /subscriptions`、`GET /publications`、`GET /alerts` 分别读取总览对应数组。

以下均为相对路径。总览示例仅列首条设备和日报，演练日期用当前库已有记录替换。

```json
{
  "stationId":"S1","simulation":true,"maxRetries":2,
  "sources":["meter-a","meter-b"],"subscribers":["local-ops","local-review"],
  "devices":[{"id":"S1-D1","name":"逆变器 01"}],
  "days":[{"date":"2026-11-01","version":1,"kwh":245184}],
  "defects":[{"id":"demo-S1-D3","deviceId":"S1-D3"}],"tasks":[],
  "messages":[],"subscriptions":[],"publications":[],"inbox":[],"alerts":[]
}
```

### 接收

`POST /messages` 请求及响应。来源取自总览，`messageNo` 为 1 至 40 个英文字母、数字、下划线或短横线，首字符须为字母或数字。仅使用虚构流水号。`kwh` 是该设备模拟读数，须为 0 至 1000000000 的整数，和站点日报原值 `dailyKwh` 分开保存。可选 `defectId` 要求同站同设备，`taskId` 仅核本站工单，工单本身无设备字段。两者和 `correctsId` 省略等同于 null。

```json
{"source":"meter-a","messageNo":"demo-001","deviceId":"S1-D1","date":"2026-11-01","dailyVersion":1,"kwh":72}
```

```json
{"id":"m-00000000000000000000000000000001","version":1,"stationId":"S1","source":"meter-a","messageNo":"demo-001","deviceId":"S1-D1","date":"2026-11-01","dailyVersion":1,"dailyKwh":245184,"kwh":72,"defectId":null,"taskId":null,"correctsId":null,"status":"accepted","reason":null,"at":"2026-11-01T12:00:00+08:00","role":"operator","actorId":null,"replayed":false}
```

本站按来源和消息号判重。相同内容重放返回原回执和 `replayed:true`，内容变化返回 409。结构和关联正确但读数无效时返回 HTTP 200、`status:"rejected"`、`kwh:null` 和固定 `reason`，原始坏读数不留存、不回显。既有拒收消息不能通过改值复用原号。错误字段、格式或类型返回 400，未授权返回 403，找不到本站关联返回 404，日报已变更、历史断档、重复纠正等冲突返回 409。这些错误不产生收件或订阅记录。

### 订阅、发布、重试

`POST /subscriptions` 请求及响应。同来源和收件箱重复订阅沿用原记录。

```json
{"source":"meter-a","subscriber":"local-ops"}
```

```json
{"id":"s-00000000000000000000000000000002","version":1,"stationId":"S1","source":"meter-a","subscriber":"local-ops","at":"2026-11-01T12:00:00+08:00","role":"operator","actorId":null,"replayed":false}
```

`POST /publications` 请求及响应。同一消息和订阅只创建一次，相同请求返回当前发布状态，改变首次模拟选项返回 409。

```json
{"messageId":"m-00000000000000000000000000000001","subscriptionId":"s-00000000000000000000000000000002","simulateFailure":true}
```

```json
{"id":"p-00000000000000000000000000000003","version":1,"stationId":"S1","messageId":"m-00000000000000000000000000000001","subscriptionId":"s-00000000000000000000000000000002","status":"failed","reason":"模拟本地投递失败","at":"2026-11-01T12:00:01+08:00","role":"operator","actorId":null,"retriesLeft":2,"history":[{"version":1,"status":"failed","reason":"模拟本地投递失败","at":"2026-11-01T12:00:01+08:00","role":"operator","actorId":null}],"replayed":false}
```

`POST /publications/p-00000000000000000000000000000003/retry` 请求如下。返回同一发布对象，`version` 每次加一，`history` 追加一项。仅 `failed` 且 `retriesLeft > 0` 可重试。成功为 `delivered`，`reason` 为空值，`retriesLeft` 为 0。旧版本、已送达、次数耗尽均返回 409。所有写响应额外含 `replayed`，列表无此字段。`actorId` 是服务端公开业务标识，角色演示下为 null。

```json
{"version":1,"simulateFailure":false}
```

`GET /alerts` 从拒收和失败历史生成告警数组。`kind` 为 `message` 或 `publication`，`subjectId` 是拒收消息或发布编号，`status` 为 `open` 或 `recovered`，未恢复时 `recoveredAt`、`recoveryId` 均为 null。恢复指向纠正消息或成功的同一发布。

```json
[{"kind":"publication","subjectId":"p-00000000000000000000000000000003","stationId":"S1","status":"recovered","reason":"模拟本地投递失败","at":"2026-11-01T12:00:01+08:00","recoveredAt":"2026-11-01T12:01:00+08:00","recoveryId":"p-00000000000000000000000000000003"}]
```

## 数据核对与复跑

- `exchange_messages`、`exchange_subscriptions` 保存不可改写的采集回执和订阅。`exchange_publications` 指向当前状态，`exchange_attempts` 逐次记录服务端时间、角色和公开身份。收件箱与告警由这些记录计算，不另写副本。拒收仅留读数摘要以判重，不返回摘要。行校验值用于发现副本损坏，不提供外部签名或身份认证。
- 既有日报被修订后，原消息重放仍使用原版本和原值。新消息必须引用当前版本。读取与 `check_restore(db)` 沿日报修订前值检查历史，核对关联、状态和连续投递次数，缺失或矛盾返回 409。停用测试站只保留历史核对，不开放业务入口。模块使用服务入口的读事务与 `BEGIN IMMEDIATE` 写事务，异常由入口统一回滚。
- 本地演练采用固定样例来源和收件箱，显式逐条发布。全站记录一次读回，没有网络、后台重发、外部延迟阈值或对端签收。

在仓库根目录运行隔离自测。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest discover -s modules/exchange -v
```

## 升级与保留

初始化幂等增建 `exchange_events`，旧四表结构与旧行校验值不变。新表按 `stationId,messageId` 对应 `exchange_messages.stationId,id`，有时间的五类各一行，含 `kind,sequence,recordId,recordVersion,expectedValue,occurredAt,delaySeconds`。电量的后三项业务关联 `recordId,recordVersion,expectedValue` 为空，日报与读数沿用原表。无日报的四类在旧主表仅用保留组合（设备与日期空串，日报版本 0，日报值 -1，读数及可选日报引用为空），接口不输出这些占位。实际业务编号、版本和当版值保存在新表。公共操作记录仍以主表的 id、version、role、actorId、status、correctsId 和原发布尝试编号对照，区分类别时按站点和消息编号左联新表。

旧库升级前先保留同版备份。初始化不回填旧行，不伪造业务发生时间。新旧回执无限期保留在本机演练库，旧客户端只能纠正旧版电量拒收，带时间的电量通过新版消息纠正。重放必须采用原请求字段。读取和恢复按原业务版本核对站点档案、模型分类绑定、缺陷流转或巡检动作前缀，核验站内接收序号、延迟和主表与扩展表联合校验值。历史版本缺失或矛盾时停止并返回 409。升级后写入的消息须由配套版本核验，与旧库交换时请使用升级前的完整备份。
