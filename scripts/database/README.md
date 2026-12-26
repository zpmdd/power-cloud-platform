# 本机数据库配置、迁移和回退

只用于本机虚构演练。直接运行 API 或用开发启动器，默认使用 MySQL。达梦使用显式配置。缺少驱动、连接失败、目标模式不对时启动失败，不会创建本地文件替代数据库。只有显式文件或临时演示选项使用 SQLite。

## 配置

在当前工程的独立 Python 环境中安装 MySQL 驱动。

```sh
python3 -m pip install -r services/api/requirements.txt
```

达梦请安装与操作系统、Python 及客户端匹配的官方 [dmPython 驱动](https://eco.dameng.com/document/dm/zh-cn/pm/dmpython-interface.html)和动态库。已验证 MySQL 8.0.36（InnoDB，utf8mb4）和 DM8（兼容模式 0，UTF-8，大小写敏感，32 KiB 页，dmPython 2.6.1）。MySQL 需要支持函数索引与检查约束。建议 MySQL 的 max_allowed_packet 至少 16 MiB，以容纳二进制转义和批次记录。

| 业务库变量 | 独立身份目录变量 | 规则 |
| --- | --- | --- |
| POWER_DB_DRIVER | 共用 | 省略为 mysql，也可指定 dm |
| POWER_DB_HOST | POWER_ACCOUNT_HOST | 默认回环地址，身份目录默认沿用业务主机 |
| POWER_DB_PORT | POWER_ACCOUNT_PORT | 默认 MySQL 3306、达梦 5236，身份目录默认沿用业务端口 |
| POWER_DB_NAME | POWER_ACCOUNT_NAME | 必填，英文字母开头，最长 63 位，只含字母、数字和下划线。达梦按大写模式名处理 |
| POWER_DB_USER | POWER_ACCOUNT_USER | 分别提供相应库或模式的授权用户 |
| POWER_DB_PASSWORD | POWER_ACCOUNT_PASSWORD | 由本机私密环境注入，避免出现在命令行、文件、前端或日志 |

演示角色只需要业务变量。账号模式另需身份目录变量，业务库也须换成**新的独立库**。数据库用途由 pc_storage 校验，身份目录、演示业务和账号业务三种用途不可混用。先停止旧进程，确认使用正确配置，再切换驱动或模式。

## 空库启动

先准备专用空库。MySQL 可在已设置上述变量且有建库权限时运行以下命令，已有库不会被覆盖。达梦由管理员预先提供空模式和相应权限。服务需要本库数据读写、元数据读取、建表、索引、触发器和升级表结构权限。首次安装及升级期间只启动一个 API 实例。中途失败请保留诊断结果，检查独立目标后再处理，DDL 可能已经提交。

```sh
python3 scripts/database/create.py
# 仅账号模式还需要身份目录
python3 scripts/database/create.py --identity
```

初次启动会自动建立本库表、索引和虚构演示记录。身份目录没有默认账号。以下是可分别使用的入口。

```sh
# 演示角色
python3 services/api/server.py
# 或用开发启动器
python3 scripts/dev/dev.py start api

# 配好独立账号业务库及身份目录后，在交互终端创建虚构身份
PYTHONPATH=services/api python3 -m identity --role operator --stations S1
python3 services/api/server.py --account-mode
# 或
python3 scripts/dev/dev.py start api admin --account-mode
```

显式 SQLite 入口仍可用。启动器的 --sqlite 对应持久演示文件，--temp-db 用独立临时业务库，--accounts 加路径选择文件账号模式。这些文件选项不能与 --account-mode 混用。

```sh
python3 services/api/server.py --db local/demo.sqlite
python3 services/api/server.py --db local/identity-business.sqlite --accounts local/accounts.sqlite
python3 scripts/dev/dev.py start api --sqlite
python3 scripts/dev/dev.py start api --temp-db
```

## 从 SQLite 副本切换

1. 停止全部写入并记录版本。分别用 SQLite 备份功能导出独立、无伴随日志的业务副本和配套身份副本，再保留一套未修改的回退副本。旧结构需先用配套版本逐步升级工作副本。用当前程序显式指定 SQLite 副本启动、核对并停止后再导入。账号模式须保持两份副本来自同一时点。请参考 [SQLite 恢复核对](../../services/api/README.md#升级和恢复)。
2. 分配独立空目标，**先迁移再启动服务**。迁移命令需要目标为空。仅演示角色执行第一条，账号模式执行后两条。传入副本路径，禁止使用在用文件。

```sh
python3 scripts/database/migrate.py demo "$DEMO_COPY"
python3 scripts/database/migrate.py identity "$IDENTITY_COPY"
python3 scripts/database/migrate.py business "$BUSINESS_COPY"
```

3. 命令只读打开副本，核对完整性、结构、外键及业务原件。目标表按依赖建立，每条记录按主键读回检查值与类型，保留活动编号及涉及原写入顺序的列表顺序。资产编号的原文和历史完整保留。先核对来源编号及其去重键，仅当规范化后的键超过 384 字符时，服务端索引用等号前缀和该键的 SHA-256 摘要代替长键。表结构模板在内存中生成，业务记录直接写入目标库。每库单独提交，全部核对成功前目标保持 loading，不允许服务接管。任一库失败时都不要切流量。查明原因后另建空目标重试，切勿手动修改用途标记。
4. 在隔离环境重新登录，核对站点权限、月电量、待审工单、历史照片字节和操作记录，重启再核。旧库中不符合目标约束的记录（例如全局编号冲突）、非配套表、活动编号游标异常或内容差异会使迁移失败。不要直接改原件。
5. 切回时先停写，留存目标库备份，切回原程序和同一时点的 SQLite 成套副本，用显式文件参数启动并复核。迁移后新增或修改的记录不会自动同步回旧副本，存在新写入时须先对账再决定回退时点。该工具不提供双写或逆向合并。

MySQL 和达梦请用各自支持的备份恢复工具成套备份并在独立目标验证。原 SQLite 离线恢复及增量脚本只接受 SQLite 文件，不能用于备份在线服务端数据库。

## 事务和核验

每次业务请求使用独立连接。MySQL 读事务使用一致性快照，达梦读事务使用串行化隔离。写事务先锁定库用途行，再核版本、办理和追加活动。同一库的写请求会串行，保留原服务的事务边界。项目月登记与月检报告在提交前双向核对。终端编号使用唯一索引，并在写事务内复核带特殊首尾空白的旧编号。更新计数按匹配行数计算，同值更新也算命中。缺陷时间按原有东八区解析器换算，服务端库日期条件在站内候选记录上过滤，数据量大时需另行测量。适配层只支持本工程使用的 SQL 子集，新增 SQL、索引或迁移必须分别在两种数据库回归。

## 复验

在仓库根目录运行。每一步使用全新空目标和虚构数据，不要在现有业务库执行。迁移测试自行生成临时 SQLite 副本。账号与迁移演练均要求独立身份目录库。

```sh
PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_config
POWER_TEST_DATABASE=demo PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_native
POWER_TEST_DATABASE=business PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_native
POWER_TEST_MIGRATION=1 PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_migration
POWER_TEST_BOUNDARIES=1 PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_boundaries
```
