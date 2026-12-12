# 电力云平台本地 API

在仓库根目录用 Python 3.9 或以上运行 `python3 services/api/server.py`。服务只监听 127.0.0.1，默认端口 8100，首次启动创建 SQLite 数据库 `local/demo.sqlite`。可用 `--db` 指定新的演示库，用 `--port` 指定端口。所有示例均为虚构数据。

仅用于本机功能演示。客户端可自行选择 X-Demo-Role，不能据此确认身份或开放网络部署。operator 负责 S1 填报、派单和修订，reviewer 负责 S1 审核，manager 只读 S1 和 S2。省略角色时模拟 operator。允许来自本机 3100、5173、5180 端口的前端请求。

## 模型与规则

- 站点是数据范围的边界。设备、附件、巡检方案及任务均按站点匹配。演示站点、设备、方案由程序生成，月计划、日报、修订记录和任务保存在 SQLite。
- 业务日按东八区，电量单位为整数 kWh，容量单位为 MW。样例覆盖 2026 年 10 至 12 月。其他月份的空明细代表没有数据。月实绩为该站当月所有日报之和，计划独立保存。修订同时写入原值、新值、原因、版本、角色和时间。
- 派单按方案创建任务，提交结果后转入待审。审核人可退回并填写原因，填报人重新提交后方可再次审核。归档为终态。每次动作追加历史。写入时在同一事务中检查当前版本与状态。过期版本返回 409。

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
| POST | /tasks | planId |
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

账号模式不接受 X-Demo-Role，演示模式不接受 Authorization。未登录或会话失效返回 401，超出角色或站点授权返回 403。仅供使用虚构数据的本机联调。业务历史中的角色字段仍是角色级记录。

## 按版本派发巡检

从 `GET /api/stations/S1/standards/plans/S1-P1` 读取当前方案和项目。向站点的 `POST /tasks` 发送 `planId`、本次预览的整数 `planVersion`，还可指定 `plannedDate`，缺省取东八区当天。派单和读取版本在一个写事务中执行。若方案已停用或版本变更，返回 409。原有只传 `planId` 的客户端继续使用文字填报，同样禁止用停用方案新派单。

按版本生成的任务在 `inspectionItems` 保留项目编号、标准编号和版本、项目名称、对象、标准、方法、填报类型与选项。以后修订、停用方案均不改写这份快照。审核与填报针对原任务版本。每次提交除原有 `action`、`version`、`note` 外，需带 `answers` 数组，每项形如 `{"itemId":"项目编号","value":"选项或填写值"}`，所有项目各出现一次。多选值为不重复的选项数组，数字传十进制字符串，整数最多 12 位、小数最多 6 位，文本最多 300 字。退回或归档仅写审核意见。任务的 `answers` 与历次提交的 `history[].answers` 分别记录最新结果和当次结果。任务操作请求最大 1 MiB，其余接口最大 64 KiB。
