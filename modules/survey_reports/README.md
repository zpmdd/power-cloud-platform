# 虚构航巡报告

本站只读报告。仅用于本机人工登记的虚构样例。覆盖只表示有影像登记的任务或设备数量。没有巡检计划范围、飞行轨迹或测温数据，不能据此推断实际覆盖率、温度或设备安全状态。初判和复检均为人工意见，以最后一次复核和关联缺陷单的当前状态分列。

## 后台接入

站内前缀 `/api/stations/{sid}/survey-reports`。运行员、审核员和管理者都可在本人获授权的站点查阅。只接受 GET，切站、换筛选和重查时清空旧下载链接，忽略已失效的响应。

| 相对路径 | 响应 |
| --- | --- |
| 根路径 | 总览、统计、任务及影像明细，空站也返回完整结构 |
| `/tasks/{taskId}` | 指定本站已完成任务的明细，结构同总览，等价于根路径传 taskId |
| `/export` 或 `/tasks/{taskId}/export` | 原查询条件加必填的 `snapshot`，返回 `application/zip`，响应带 SHA-256 摘要和下载名 `电力云平台-survey-report.zip` |

所有筛选均可省略，多个条件同时满足。不传表示全部。空值、重复、未知参数和任务路径再次传 taskId 均为 400。

| 参数 | 取值与范围 |
| --- | --- |
| taskId | 首批或复检批引用的已完成任务。跨任务时保留整条链，同一影像单在同份报告只计一次 |
| deviceId、caseId | 站内设备编号、影像单编号。可缩小批量导出范围 |
| startMonth、endMonth | 东八区首批登记月 `YYYY-MM`，可单侧指定，包含两端 |
| status | 影像单当前状态 `pending / interpreted / paired / submitted / returned / approved` |
| finding | 最近一次复检意见 `clear / abnormal / unknown`。unknown 表示尚无复检意见，退回后仍展示上次意见，须结合 status |
| defectStatus | 缺陷单当前状态 `reported / submitted / returned / archived / none`。none 表示没有关联单 |

例如先查 `?startMonth=2026-11&status=approved`，下载时使用 `/export?startMonth=2026-11&status=approved&snapshot=<本次响应的摘要>`。403 表示无站点权限，404 表示路径或本站对象不存在，405 表示请求方法不支持。409 表示快照失效、证据不完整或当前范围无法导出。413 表示超出导出限制。请显示服务返回的 error，冲突后重新查询，不自动代换快照。

## 返回字段

- 顶层 `{stationId,simulation:true,notice,filters,tasks,devices,summary,periods,items,snapshot,exportBlocked}`。filters 仅含生效条件。snapshot 为 64 位小写十六进制。exportBlocked 为 null 或不可下载原因，非空时禁用导出。字节内容在实际下载时逐图核验。
- 计划任务另外返回 `planId,planVersion,plannedDate,templateId,templateVersion,templateName,deviceIds`，按任务登记时的版本和清单核对。每批原图在 HTML 和 CSV 内分别保留计划日期、计划与模板版本和原设备次序。手工任务不带这些字段。
- tasks 为本站全部已完成任务选项 `{id,code,name,nestId,droneId,version,note,reviewNote,count}`，note 为完成说明，reviewNote 可空。devices 为本站设备选项 `{id,name,type,count}`。count 为筛选命中的关联影像单数，保留零。跨任务复检会在两个任务下各关联一次，不能将各任务 count 相加当总数。单任务详情也保留两批所需的选项。
- items 按最近更新在前。每项含 `id,stationId,taskId,recaptureTaskId,deviceId,status,version,capturedAt,updatedAt,initialFinding,finding,returnCount,history,defectId,defect`。taskId 指首批，recaptureTaskId 未登记时为 null。初判和最近复检意见未填时为 null。时间为东八区 ISO 字符串。history 依版本升序保留[影像流程](../imagery/README.md)各步业务字段和 version、action、at、role，不含请求号和人员编号。每次 compare 均保留，return 表示退回，后续 compare 为更正。原图按同站 `/imagery/{影像单id}/photos/{图id}` 读取，图号取自 capture 和 recapture 两步的 visible、thermal。
- defectId、defect 无单时均为 null。有单时 defect 为 `{id,categoryId,categoryName,status,version,reportedAt,result,history}`，result 可空，history 各项含 `version,action,status,role,at,note`。仅展示对应工单，可按同站 `/defects/{defectId}` 追查消缺附图。
- summary 含 `total,coveredTasks,completedTasks,coveredDevices,availableDevices,paired,approved,returns,defects,archived,byStatus,byInitial,byFinding,byDefectStatus,byCategory`。total 为影像单数，coveredTasks 和 coveredDevices 为命中去重数，限定任务时只计所选任务。completedTasks 和 availableDevices 为站内已完成任务和设备基数，限定对应编号时基数为 1。paired 为两批齐备数，approved 为已复核数，returns 为退回次数，defects 和 archived 仅计关联工单及其中已归档数。四项状态和判读分布均为枚举到数量的对象，含零，判读未填计 unknown。byCategory 为按报缺时类别分组的 `{categoryId,categoryName,count}` 数组。
- periods 按首批登记月升序，每项为 `{month,...summary}`，仅列命中月份。按当前处理状态回看这些首批登记，同一影像单后续修订和跨月复检不会重复计入。无命中时 items 和 periods 为空数组。

## 离线核对

每次最多 8 单、32 幅图、原图合计 16 MiB，判读与缺陷历史合计最多 256 步。无命中或任一单尚缺复检批时不出包，可缩小范围。已有两批但尚未复核时保留实际状态。解压后打开 `index.html`，与 `details.csv`、`images/` 下四幅原图逐单对照。每单按首批可见光、首批红外、复检可见光、复检红外顺序编号。原始文件名只作说明，文件路径由服务生成。图号、影像单号、任务号、设备、字节数和 SHA-256 可追查。CSV 为带 BOM 的 UTF-8，文本按单元格转义并防止公式执行。离线包不含其他业务附图。

`details.csv` 每幅图一行，另逐行记录每次判读、退回、更正、复核及工单处理。图件标号如 `001-1`，首批判读对应 1、2，复检比对和后续处理对应 3、4。序号只在本包有效，跨报告请以影像单号和原图编号核对。CSV 中为防公式执行添加的前置单引号不属于原始说明。解压后可在解压目录执行 `shasum -a 256 -c checksums.sha256` 核对所有图件、HTML 和 CSV 的文件摘要。包内校验清单用于核对文件完整性，不能证明签发身份。

报告、工单处理记录与原图共用一次站内读取。快照绑定本站的完整查询结果（含任务和设备选项）、条件和图件元数据。图件缺失或校验不符时拒绝整个导出，不省略该单。若任务说明、意见、图件或工单处理版本变化，即使统计数相同也需重新查询。服务仅在内存中生成下载内容，不在服务器保存报告副本。

下载时先核对响应的 `Content-Digest`，再比对 ZIP 文件注释中的 64 位 ASCII 快照与本次查询的完整快照。这样可识别与旧摘要一起误送的旧包，即使新旧文件名的前八位相同也能区分。新版后台收到没有快照注释的旧版响应会提示重新查询，请使用配套服务。上述核对用于防止文件错配，不提供电子签署。

## 本机验证

从仓库根目录运行下列命令。测试只用虚构记录、程序生成的色块、内存库、临时目录及系统分配的回环端口。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest discover -s modules/survey_reports -v -b
```
