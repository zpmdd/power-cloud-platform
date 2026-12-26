# 航巡影像与复核

仅在本机使用虚构样例。本模块处理手工登记的影像和人工结论。图中标记使用相对位置，不连接设备，不处理飞行坐标，不从色块推算温度。演练中复核通过且复检仍为异常时，会在同站的缺陷管理里实际新增一张带有「虚构航巡」前缀的工单，参与本机缺陷统计。虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

总览按最近动作从新到旧列出，同秒按最后一步写入顺序排列，同号重放不改变顺序。打开单据时请核对完整影像编号。

航巡建单后的处理记录必须从报缺连续到当前版，动作、角色、状态及处理结果须与工单相符。缺中间退回或最终归档回执时，关联影像、工单及含该单的统计或报告会返回 409。缺归档回执的单据不进入案例库，中间缺步的案例不能预览或共享。离线恢复另逐步核对站内操作，发现不一致时请保留两份副本并对照独立的健康备份。两份副本若同时缺失整套业务、引用和对应操作，仍需借助原始基准判断。

## 流程与字段

根路径为 `/api/stations/{sid}/imagery`。运行员和审核员分工，管理者只读。下列请求均不带查询参数。每次写入带独立的 `requestId`，1 至 96 个 ASCII 字母、数字、下划线或短横线。同一身份、同一路径和相同内容的原号重放只返回当前记录。更改提交内容应使用新号。更新须传当前正整数版本号，409 时先重读。

| 方法和路径 | 身份 | 执行步骤和所需字段 | 新状态 |
| --- | --- | --- | --- |
| POST 根路径 | 运行员 | capture 首批。传 taskId、deviceId、visible、thermal | pending 待初判 |
| POST /{id}/actions | 运行员 | interpret 初判。传 version、action、x、y、finding、note | interpreted 等复检图 |
| POST /{id}/recapture | 运行员 | recapture 复检批。传 version、taskId、deviceId、visible、thermal | paired 待比对 |
| POST /{id}/actions | 运行员 | compare 复检。传 version、action、x、y、finding、note。异常另传 categoryId 和 categoryVersion | submitted 待复核 |
| POST /{id}/actions | 审核员 | return 退回。传 version、action、note。运行员更正后再次 compare | returned 待更正 |
| POST /{id}/actions | 审核员 | approve 复核通过。传 version、action、note。正常结束，异常一次建单 | approved 已复核 |

- 计划任务的 `deviceIds` 保留任务登记时的设备编号和次序。首批和复检分别核对所选任务的原清单。清单外设备返回 409，修改模板不会追溯改动历史范围。未带 `deviceIds` 的手工任务仍可选择本站设备。
- 任务从本站已完成的航巡任务中选。首批按任务和设备唯一，复检必须是同一设备，可关联同一任务或另一已完成的任务。两批的可见光和红外示意图均为 `{"name":"虚构样例.png","dataUrl":"data:image/png;base64,…"}`。仅 PNG 或 JPEG，每张最多 512 KiB，请用四张内容不同的图。文件名至多 100 个字符，不带路径。
- x 和 y 均为 0 至 1000 的整数。左上角为 (0,0)，右下角为 (1000,1000)。本机演练假定同批两幅图已对齐。finding 为 clear 或 abnormal。note 必填，1 至 300 字的虚构说明。复检为 abnormal 时选择适用本站该设备类型的启用类别并带上版本，类别变更后需要退回重新核对。
- 各次动作只提交表中所需字段和请求号，capture 和 recapture 由请求路径确定，无需传 action。服务端填入角色、身份和时间。演示模式的 actorId 为 null，账号模式使用当前账号的公开编号。审核员不能兼任本单运行员。

## 查询与示例

- GET 根路径返回 `{stationId,simulation:true,notice,tasks,devices,categories,items}`。tasks 只列已完成任务，包含 id、code、name。devices 含 id、name、type。categories 只列启用类别，含 id、name、deviceType、version。items 是本站所有完整影像记录，最近更新在前。
- GET /{id} 返回单条影像记录，与写操作成功时的结构相同。按返回的 allowedActions 提供后续操作。获准角色可以根据 history 回看以前的标注、退回和修订。复核通过后若有 defectId，可用本站 GET /defects/{defectId} 追查。
- 从缺陷工单详情取 `imageryId`，请求 GET /{imageryId}/evidence 可按总览结构回看该单的证据。仅含该设备、首批与复检批的关联任务和一张已建单的判读记录。无关联时返回 404。请同时核对站号、设备、影像编号和缺陷单号。
- GET /{id}/photos/{photoId} 读取本单对应的图片二进制，沿用站点身份验证，保存前可按 size 和 sha256 核对。照片标识只取自本单历史。

首批记录结构示例，编号和摘要作缩写。真实图片编号、影像记录号、任务号均为 32 位小写十六进制，sha256 为 64 位小写十六进制。

```json
{
  "id":"C", "stationId":"S1", "simulation":true,
  "deviceId":"S1-D1", "taskId":"T", "defectId":null,
  "status":"pending", "version":1, "allowedActions":["interpret"],
  "history":[
    {"version":1,"action":"capture","at":"2026-11-03T14:03:00+08:00","role":"operator","actorId":null,
     "requestId":"sample-01","deviceId":"S1-D1","taskId":"T",
     "visible":{"id":"V","name":"虚构首批.png","mime":"image/png","size":2867,"sha256":"…"},
     "thermal":{"id":"H","name":"虚构首批红外.png","mime":"image/png","size":3211,"sha256":"…"}}
  ]
}
```

初判、复检和审核示例。实际使用时在初判和复检之间先上传复检批，按当前版本及总览中的类别提交。

```json
{"version":1,"requestId":"sample-02","action":"interpret","x":410,"y":520,"finding":"abnormal","note":"虚构色块待比对"}
```
```json
{"version":3,"requestId":"sample-04","action":"compare","x":415,"y":530,"finding":"abnormal","note":"虚构复检仍有色块","categoryId":"INV-TEMP","categoryVersion":1}
```
```json
{"version":4,"requestId":"sample-05","action":"approve","note":"已核对虚构样例"}
```

每个历史步骤都有 version、requestId、action、at、role、actorId 以及本次操作的业务字段。异常比对额外记录当时的 categoryName。建单时顶层 defectId 即关联单号。打开报告前请核对两次任务编号、设备和两轮影像，复核意见仅适用于该次演练。
