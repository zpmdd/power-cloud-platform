# 电力云平台本机账号

仅供本机使用虚构账号联调。默认使用独立 MySQL 身份库，可切换达梦。参照[数据库手册](../../../scripts/database/README.md)配置身份目录，交互建号时省略 `--db`，启动时传入 `--account-mode`。下面文件示例显式使用 SQLite。首次打开仅建空表，无默认账号、默认口令或自助注册。请勿使用真实账号或对外提供服务。

## 交互建号

在仓库根目录的交互终端执行以下命令。示例将账号库放在临时目录中，两个命令使用同一文件。首次输入新的虚构用户名和两次口令，第二次使用不同的虚构用户名。

```sh
ACCOUNT_DB="$(mktemp -d)/accounts.sqlite"
PYTHONPATH=services/api python3 -m identity --db "$ACCOUNT_DB" --role operator --stations S1
PYTHONPATH=services/api python3 -m identity --db "$ACCOUNT_DB" --role manager --stations S2
```

- 口令通过 `getpass` 输入并确认，无法关闭回显时停止。请勿将口令写入命令行、日志或文件。用户名区分大小写，1 至 128 个可打印字符，首尾不能有空白。口令不能为空或全为空白，UTF-8 编码最多 1024 字节。重名会被拒绝。
- 建号时指定初始角色及站点。每个账号至少授权一站。当前 `domain.SCOPES` 允许 operator 和 reviewer 使用 S1，manager 可选 S1、S2 或两站。多站用空格分隔。
- 账号库必须独立于业务库。仓库内仅可放在根目录的 `local/`、`private/` 或受忽略的 `.secrets/` 中，也可使用仓库外的独立目录。新文件按 `0600` 权限创建。库中保存用户名、角色、站点及每个账号独立的 16 字节随机盐、迭代次数和口令派生值。PBKDF2-HMAC-SHA256 使用 [OWASP 列出的 600,000 次迭代参数](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2)。

## 服务端调用

将 `services/api` 加入模块搜索路径后，使用 `from identity import Identity, create_account`。路径参数均为 `pathlib.Path`。

| 调用 | 行为 |
|---|---|
| `Identity(path)` | 启动时创建一个实例，同进程所有请求线程共享。 |
| `login(body)` | 仅接收含 `username`、`password` 的字典。返回 `token`、`username`、`role`、`stations`、`actorId` 和东八区 ISO 时间 `expiresAt`。 |
| `current(authorization)` | 传入完整的 Bearer 授权头。返回登录结果中除 `token` 之外的字段，包含同一 `actorId`。 |
| `logout(authorization)` | 传入相同格式的授权头，仅注销该会话，返回 `None`。 |

大屏由服务端根据专用本机来源设置 `screen=True`，登录、查询当前身份和注销沿用相同标记。登录时核对管理者岗位及实际可见站点，服务端另行限定展示接口。后台和 PAD 会话均不能替代大屏会话，反向也一样。请求体不接受该标记。

会话在登录一小时后到期，访问不会续期。进程内仅以令牌摘要索引会话，重启后需要重新登录。请勿记录口令或授权头。请求错误抛出 `domain.Problem`，参数错误为 400，账号或口令错误、会话缺失或失效为 401，重名为 409，账号库不可用为 503。

调用方负责隔离演示模式与账号模式，拒绝账号模式中的 `X-Demo-Role`，用 `current` 返回的角色检查操作权限，并按账号的 `stations` 过滤列表和校验每个资源请求。只按角色筛选会扩大部分账号的站点范围。

本机自动化测试可调用 `create_account(path: Path, username: str, password: str, role: str, stations: Collection[str]) -> None`。站点可传列表、元组、集合或冻结集合。只在独立临时库中使用运行时生成的虚构账号，禁止将该函数挂载为网络接口。

## 业务操作人编号

`actorId` 是账号在本机账号库内的稳定公开编号，由 16 个独立随机字节编码为 32 位小写十六进制字符串。它与用户名、口令和会话令牌分别生成。相同角色的不同账号有不同编号，同一账号重新登录或重启服务后沿用原编号。另建账号库时，即使使用相同用户名也会重新分配。

编号仅用于区分虚构业务操作人，不授予角色、站点或操作权限。业务记录从已认证会话中取 `actorId`，不要写入登录名、口令、令牌或完整会话。演示角色没有对应的账号编号。旧业务记录不按角色反推个人。

首次打开旧账号库时，在同一写事务中补齐缺少的 `identity_actors` 映射，并将原岗位及站点登记为 `identity_versions` 的第 1 版，默认启用。旧库没有建号时间，该版时间留空。新建账号、分配编号及初始版本一并提交。此后按每个编号的最新版本判断启停与权限，原账号表中的初始岗位及站点不随修订改变。请完整保留独立账号库，旧程序回退只用升级前的副本。

## 本机管理已有虚构账号

仅在独立临时样例库调用 `from identity import AccountDirectory`。构造 `directory = AccountDirectory(path)` 时传入已有账号库的 `pathlib.Path`。模块不创建账号，也不提供 HTTP 管理入口。

| 调用 | 行为 |
| --- | --- |
| `directory.list()` | 按稳定编号列出全部现有账号，包括已停用的账号。空库返回空列表。 |
| `directory.get(actor_id)` | 按 `actorId` 读取一条当前设置。 |
| `directory.update(actor_id, version, enabled=False)` | 按读取到的当前版本停用。恢复时先读最新版本，再传 `enabled=True`。 |
| `directory.update(actor_id, version, role="manager", stations=["S2"])` | 设置内置岗位和完整站点集合。两项必须同时传入，可同时指定启停。 |
| `directory.update(actor_id, version, hidden_pages=["daily"])` | 将生产日报从该账号的工作台导航中隐藏。传空列表清除选择，省略则保留。 |
| `directory.history(actor_id)` | 按版本倒序返回历次设置，每版额外含东八区时间 `changedAt`。 |

列表、单查和更新结果包含 `actorId`、`enabled`、`role`、`stations`、`version`，以及可选的 `hiddenPages`。不要用登录名或人员档案姓名指定变更对象。站点不得超出角色范围，顺序和重复项不计为变更。参数无效或没有实质变化返回 400，编号不存在返回 404，并发旧版本返回 409。冲突后请重新读取并核对目标设置。

变更成功会追加一版。服务在下一次常规业务请求核对该编号的最新版本，之前的所有登录状态失效，其他账号不受影响。已进入处理的请求不会被回溯撤销。停用后无法登录。恢复或换岗后需使用原口令重新登录，`actorId` 不变。

## 工作台菜单选择

显式启用本机演练管理后，管理人在调整其他账号岗位时可一起选择隐藏哪些业务页面。`GET /api/trial-access` 的 `menuPageIds` 列出可选页面，对账起始页和组织管理保留。`PUT /api/trial-access/accounts/{actorId}` 允许在完整设置中附带 `hiddenPages`。岗位、站点、启停和菜单共用同一账号版本。旧账号库首次打开时补充可空列，默认保留原导航。

非空选择随该账号的版本历史、管理回读和登录结果返回。重新登录后，工作台从默认导航或本站已应用的菜单中移除对应入口。同一岗位的其他账号不受影响。入口显示不改变业务读写、导出、直接访问页面或站点授权。

## 独立验证

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s services/api/identity -v
```

测试使用独立临时文件，覆盖建号、旧库并发升级、编号唯一性与碰撞回滚、启停恢复、并发改岗、权限交集、跨进程失效、重启、注销和到期。手工验收可用前述两个虚构账号分别登录，确认 operator 仅获 S1、manager 仅获 S2。注销任一会话后，其授权头应返回 401，另一会话仍有效。新建服务实例后旧授权头应全部失效，重新登录时各自的 `actorId` 应与重启前一致。验收结束后清理临时账号库。
