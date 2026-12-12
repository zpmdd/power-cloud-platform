# 电力云平台本机账号

仅供本机使用虚构账号联调。使用 Python 3.9 标准库和独立 SQLite 文件。首次打开仅建空表，无默认账号、默认口令或自助注册。请勿使用真实账号或对外提供服务。

## 交互建号

在仓库根目录的交互终端执行以下命令。示例将账号库放在临时目录中，两个命令使用同一文件。首次输入新的虚构用户名和两次口令，第二次使用不同的虚构用户名。

```sh
ACCOUNT_DB="$(mktemp -d)/accounts.sqlite"
PYTHONPATH=services/api python3 -m identity --db "$ACCOUNT_DB" --role operator --stations S1
PYTHONPATH=services/api python3 -m identity --db "$ACCOUNT_DB" --role manager --stations S2
```

- 口令通过 `getpass` 输入并确认，无法关闭回显时停止。请勿将口令写入命令行、日志或文件。用户名区分大小写，1 至 128 个可打印字符，首尾不能有空白。口令不能为空或全为空白，UTF-8 编码最多 1024 字节。重名会被拒绝。
- 角色及站点在建号时固定。每个账号至少授权一站。当前 `domain.SCOPES` 允许 operator 和 reviewer 使用 S1，manager 可选 S1、S2 或两站。多站用空格分隔。
- 账号库必须独立于业务库。仓库内仅可放在根目录的 `local/`、`private/` 或受忽略的 `.secrets/` 中，也可使用仓库外的独立目录。新文件按 `0600` 权限创建。库中保存用户名、角色、站点及每个账号独立的 16 字节随机盐、迭代次数和口令派生值。PBKDF2-HMAC-SHA256 使用 [OWASP 列出的 600,000 次迭代参数](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#pbkdf2)。

## 服务端调用

将 `services/api` 加入模块搜索路径后，使用 `from identity import Identity, create_account`。路径参数均为 `pathlib.Path`。

| 调用 | 行为 |
|---|---|
| `Identity(path)` | 启动时创建一个实例，同进程所有请求线程共享。 |
| `login(body)` | 仅接收含 `username`、`password` 的字典。返回 `token`、`username`、`role`、`stations`、`actorId` 和东八区 ISO 时间 `expiresAt`。 |
| `current(authorization)` | 传入完整的 Bearer 授权头。返回登录结果中除 `token` 之外的字段，包含同一 `actorId`。 |
| `logout(authorization)` | 传入相同格式的授权头，仅注销该会话，返回 `None`。 |

会话在登录一小时后到期，访问不会续期。进程内仅以令牌摘要索引会话，重启后需要重新登录。请勿记录口令或授权头。请求错误抛出 `domain.Problem`，参数错误为 400，账号或口令错误、会话缺失或失效为 401，重名为 409，账号库不可用为 503。

调用方负责隔离演示模式与账号模式，拒绝账号模式中的 `X-Demo-Role`，用 `current` 返回的角色检查操作权限，并按账号的 `stations` 过滤列表和校验每个资源请求。只按角色筛选会扩大部分账号的站点范围。

本机自动化测试可调用 `create_account(path: Path, username: str, password: str, role: str, stations: Collection[str]) -> None`。站点可传列表、元组、集合或冻结集合。只在独立临时库中使用运行时生成的虚构账号，禁止将该函数挂载为网络接口。

## 业务操作人编号

`actorId` 是账号在本机账号库内的稳定公开编号，由 16 个独立随机字节编码为 32 位小写十六进制字符串。它与用户名、口令和会话令牌分别生成。相同角色的不同账号有不同编号，同一账号重新登录或重启服务后沿用原编号。另建账号库时，即使使用相同用户名也会重新分配。

编号仅用于区分虚构业务操作人，不授予角色、站点或操作权限。业务记录从已认证会话中取 `actorId`，不要写入登录名、口令、令牌或完整会话。演示角色没有对应的账号编号。旧业务记录不按角色反推个人。

首次打开旧账号库时，服务在同一写事务中创建独立的 `identity_actors` 映射表并为缺少编号的账号补齐映射，原账号表和授权范围保持不变。新建账号与分配编号一并提交。请随账号库保存映射表，避免历史记录失去对应关系。旧版服务只识别原账号表，若需回退旧程序，请保留并使用升级前的账号库副本。

## 独立验证

```sh
PYTHONPATH=services/api:. python3 -m unittest discover -s services/api/identity -v
```

测试使用独立临时文件，覆盖建号、旧库并发升级、编号唯一性与碰撞回滚、持久化、站点范围、并发、注销和到期。手工验收可用前述两个虚构账号分别登录，确认 operator 仅获 S1、manager 仅获 S2。注销任一会话后，其授权头应返回 401，另一会话仍有效。新建服务实例后旧授权头应全部失效，重新登录时各自的 `actorId` 应与重启前一致。验收结束后清理临时账号库。
