# 电力云平台本地 API

在仓库根目录用 Python 3.9 或以上运行 `python3 services/api/server.py`。服务只监听 127.0.0.1，默认端口 8100，首次启动创建 SQLite 数据库 `local/demo.sqlite`。可用 `--db` 指定新的演示库，用 `--port` 指定端口。所有示例均为虚构数据。

仅用于本机功能演示。客户端可自行选择 X-Demo-Role，不能据此确认身份或开放网络部署。operator 负责 S1 填报、派单和修订，reviewer 负责 S1 审核，manager 只读 S1 和 S2。省略角色时模拟 operator。允许来自本机 3100、5173、5180 端口的前端请求。

## 模型与规则

- 站点是数据范围的边界。设备、附件、巡检方案及任务均按站点匹配。服务提供内置演示站点、设备和方案。新增巡检方案目录、标准引用及版本与月计划、日报、修订记录和任务一起保存在 SQLite。
- 业务日按东八区，电量单位为整数 kWh，容量单位为 MW。样例覆盖 2026 年 10 至 12 月。其他月份的空明细代表没有数据。月实绩为该站当月所有日报之和，计划独立保存。修订同时写入原值、新值、原因、版本、角色和时间。
- 派单按方案创建任务，提交结果后转入待审。审核人可退回并填写原因，填报人重新提交后方可再次审核。归档为终态。每次动作追加历史。写入时在同一事务中检查当前版本与状态。过期版本返回 409。

## 升级和恢复

使用持久库时，先停止写入并关闭服务，记录程序提交号。使用 SQLite 的备份功能分别保存业务库和启用账号模式时的账号库。对副本运行 `PRAGMA integrity_check`，核对返回 `ok`。保留原库，在副本上验证启动、两站可见范围、工单总数与按方案分组合计、历史和图片读取。

旧程序只识别内置方案。直接用它打开升级后的库，可能仍能读取工单详情，但按方案分组会漏掉新增方案的工单。恢复前另存当前完整数据，按所选时间点成套恢复程序、业务库和对应账号库，再核对上述项目。升级前的备份不含之后的新增记录。

## 请求

前缀为 `/api`，除站点列表 `GET /stations` 外，下表均相对 `/stations/{stationId}`。写入使用 JSON，成功返回资源或列表，失败返回含 error 的对象。

| 方法 | 路径 | 用途及参数 |
|---|---|---|
| GET | /devices、/devices/{id} | 设备清单、详情 |
| GET | /attachments/{attachmentId} | 下载虚构文本附件 |
| GET | /energy?month=2026-11、/export?month=2026-11 | 月计划和日报汇总、日报 CSV |
| PUT | /energy/{YYYY-MM-DD} | kwh、version、reason，返回修订后的整月数据 |
| GET | /energy/{YYYY-MM-DD}/history | 按版本递增的修订历史 |
| GET | /plans、/tasks | 巡检方案、含历史的任务列表 |
| POST | /tasks | planId，可带 planVersion、plannedDate、plannedEndDate，未知字段返回 400 |
| POST | /tasks/{id}/actions | action 为 submit、return 或 archive，提供 version 和 note，归档时 note 可省略 |

运行 `python3 -m unittest discover -s services/api -v` 验证并发修订。

## 可选本机账号模式

[交互建号和会话说明](identity/README.md)提供虚构账号创建命令。请先在同一终端设置好 `ACCOUNT_DB` 并建号。启动只监听回环地址的第二个服务。

```sh
python3 services/api/server.py --port 8101 --accounts "$ACCOUNT_DB" --db local/identity-business.sqlite
```

账号库、账号业务库和演示业务库使用三个独立文件。账号模式只允许本机后台端口 3100 或 3101。辅助大屏和 PAD 使用原演示服务，无法访问账号模式的数据。未配置正式身份源或生产所需的组织授权同步。

| 方法 | 地址 | 用途 |
|---|---|---|
| POST | `/api/login` | JSON 字段 username 和 password。成功返回当前用户、角色、站点、到期时间和本次会话令牌。 |
| GET、PUT、POST | `/api/stations` 及其子资源 | 以 Authorization Bearer 会话指定的角色和账号站点交集为准。列表、详情、下载和操作在同一入口校验。 |
| POST | `/api/logout` | 携带同一会话，提交空 JSON 对象，注销会话。 |

账号模式不接受 X-Demo-Role，演示模式不接受 Authorization。未登录或会话失效返回 401，超出角色或站点授权返回 403。仅供使用虚构数据的本机联调。业务历史中的角色字段保留原义。登录响应另含随机公开业务编号 `actorId`。它不能用于登录、授权或关联不同账号库。

## 按版本派发巡检

巡检任务从派单开始，每次实际流转增加一个版本。服务核对记录条数、动作顺序、岗位、时间和当前状态。若历史缺失或与版本不符，`GET /tasks` 仅对该单返回 `historyIncomplete: true` 及空的 `history`，不改库中原值。该单只供核对，提交、退回或归档返回 409。批审包含此类记录时整批回滚。旧文字工单不需要补齐新版的方案、照片或计划起止字段。

从 `GET /api/stations/S1/standards/plans/S1-P1` 读取当前方案和项目。向站点的 `POST /tasks` 发送 `planId`、本次预览的整数 `planVersion`，还可指定 `plannedDate`，缺省取东八区当天。派单和读取版本在一个写事务中执行。若方案已停用或版本变更，返回 409。原有只传 `planId` 的客户端继续使用文字填报，同样禁止用停用方案新派单。

按版本生成的任务在 `inspectionItems` 保留项目编号、标准编号和版本、项目名称、对象、标准、方法、填报类型与选项。以后修订、停用方案均不改写这份快照。审核与填报针对原任务版本。每次提交除原有 `action`、`version`、`note` 外，需带 `answers` 数组，每项形如 `{"itemId":"项目编号","value":"选项或填写值"}`，所有项目各出现一次。多选值为不重复的选项数组，数字传十进制字符串，整数最多 12 位、小数最多 6 位，文本最多 300 字。退回或归档仅写审核意见。任务的 `answers` 与历次提交的 `history[].answers` 分别记录最新结果和当次结果。巡检任务与缺陷工单的单笔动作请求（`POST .../tasks/{id}/actions` 及 `POST .../defects/{id}/actions`）最大 4 MiB，其余接口最大 64 KiB。

按版本派发时，服务端同时保存当时的工作计划 `workPlan`、执行周期 `cycle` 和计划日期 `plannedDate`。单笔与导入使用相同的快照。原有任务缺少这些字段时保持未记录，查询时不根据新版方案或工单创建时间补填。执行周期表示派发时采用的方案设置，本机不会自动生成下期工单。

跨日任务须同时提交 `planVersion`、开始日 `plannedDate` 与结束日 `plannedEndDate`，如 `{"planId":"S1-P1","planVersion":1,"plannedDate":"2026-12-31","plannedEndDate":"2027-01-02"}`。日期为东八区自然日，含首尾。结束日不得早于开始日。一次派单只创建一张工单，整个期间共用同一组填报、审核与归档历史。单日任务仍只保存 `plannedDate`，未指定结束日或起止相同均视为单日。

### 批量派发与审核

运行员可用 `GET /tasks/import` 下载本站虚构样表，替换示例行后在同一路径 POST 预检和确认。每行按起止日期派发一张工单，同一批可有不同计划期间。审核员可通过 `POST /tasks/review` 一次退回或归档多张已提交的巡检单。两种操作每批最多 20 行，按本站逐行检查版本，整批提交或撤销。预检不生成工单，已成功的导入请求按原号和原内容重试时返回首次结果。详见[巡检任务批处理](task_batch.md)。

### 随单照片

提交时可选传 `photos`，每次最多 3 张，每张不超过 512 KiB。仅用虚构样例。新图包含 `name` 和 PNG 或 JPEG 的 `dataUrl`。退回重提时，传 `{id}` 可保留上次提交中的对应图片，省略数组或传空数组表示本次不附图。归档或退回不能传照片。任务列表与历史只返回引用，按站点和任务读取原图。照片与答案同事务提交。完整规则和二进制读取路径见[巡检照片](../../modules/evidence/README.md)。

## 发电计划、日报和上网口径

`GET /energy?month=YYYY-MM` 和日报修订的响应均包含 `hasPlan`。为兼容原来的数字格式，未建计划的 `planKwh` 仍返回 0，此时 `hasPlan` 为 false。已建零计划的 `hasPlan` 为 true。无日报时 `days` 为空数组，实报零时保留对应的日期和版本。未报、未建计划或计划为零时不展示完成率。年度比率按计划为正且已有实报的月份计算，计划与实报合计各自独立。

| 方法 | 相对站点路径 | 用途 |
|---|---|---|
| GET | `/generation?month=YYYY-MM` | 查询当月计划、版本、缺报日期。未建计划值为 null、版本为 0 |
| PUT | `/generation/plans/{YYYY-MM}` | 传 version、kwh、reason，新建或修订月发电计划 |
| POST | `/generation/days/{YYYY-MM-DD}` | 传 kwh、reason，补录缺报日。已存在时返回 409，修订走原 energy 接口 |
| GET | `/generation/plans/{YYYY-MM}/history` | 回看计划版本和变更原因 |
| GET | `/generation/days/{YYYY-MM-DD}/history` | 回看日报补录和后续修订 |

发电计划与上网计划分别维护。详见[发电补报](../../modules/generation/README.md)、[多口径计量](../../modules/metering/README.md)和[报表](../../modules/reports/README.md)。

## 站内操作记录

管理者可在授权站内读取 `GET /activity`，按业务分类及记录号分页。可查询生产与巡检、计量、站点与组织、设备、终端、考核、缺陷与案例共享、安全管理、月检、培训及持证等业务。导入按实际变更的业务对象记录，批派和批审按工单记录。通过预审时保留申请和新工单两条关联操作。

巡检标准、方案与标准引用的版本变动分别记录。上网月计划和独立计量日报也有独立分类，可按业务日期和版本对照原始变更。记录与业务写入处于同一事务。读取、预检、拒绝、冲突、同一请求的幂等重放都不新增变更记录。仅保留业务编号、操作、版本、角色、时间和站点等元数据。独立身份模式还记录 `actorId`，演示模式该字段为 null。旧记录不推断操作人。具体字段和分页方式见[站内操作记录](../../modules/activity/README.md)。

这是本机业务变更清单，仅覆盖已接入的流程。它不表示人员已获正式授权，也不能替代正式签名或生产审计。升级本机账号库前请先保留旧库副本，回退旧程序需使用对应副本。
