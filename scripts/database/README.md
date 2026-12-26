# 电力云平台数据库配置与复验

只用于本机虚构演练。直接运行 API 或用开发启动器，默认使用 MySQL。达梦使用显式配置。缺少驱动、连接失败、目标模式不对时启动失败，不会创建本地文件替代数据库。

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

## 升级和恢复

升级前停止写入，使用对应数据库的备份工具，记录代码版本、时点和数据库用途。账号模式下分别备份业务和身份目录，在独立目标成套恢复并验证。保留原件和之前的服务版本。切换后的新增记录需要先对账，禁止用旧快照直接覆盖。

MySQL 分库、达梦分模式还原到空目标，启动服务前按[恢复说明](../recovery/README.md)核对预留清单、约束、触发器及原件。如果预检提示约束未启用，请保留失败副本，核对导入记录和原始定义。管理员在另一份隔离副本上确认已有数据符合约束且约束实际生效后，再重新预检。

## 事务和核验

每次业务请求使用独立连接。MySQL 读事务使用一致性快照，达梦读事务使用串行化隔离。写事务先锁定库用途行，再核版本、办理和追加活动。同一库的写请求会串行，保留原服务的事务边界。项目月登记与月检报告在提交前双向核对。终端编号在写事务内跨站查重，包含带特殊首尾空白的旧编号。旧库有重号时保留档案，停用并改号后再启用。下次初始化补建唯一索引。更新计数按匹配行数计算，同值更新也算命中。缺陷时间按原有东八区解析器换算，服务端库日期条件在站内候选记录上过滤，数据量大时需另行测量。适配层只支持本工程使用的 SQL 子集，新增 SQL、索引或迁移必须分别在两种数据库回归。

初始化会在读取表结构前申请每个数据库或模式的会话锁，最多等待 20 秒，连接关闭后释放。这样可以跨越建表产生的隐式提交。MySQL 使用 [GET_LOCK](https://dev.mysql.com/doc/refman/8.0/en/locking-functions.html)，达梦需提供 [DBMS_LOCK.REQUEST](https://eco.dameng.com/document/dm/zh-cn/pm/dbms_lock-package.html) 的执行权限。请在同一数据库实例上完成初始化，集群跨节点升级仍应只由一个进程执行。普通业务请求不使用初始化锁。

## 复验

如需手动验证，先准备本机隔离环境，严禁指向开发库或正式库。每条原生联调命令需要一组全新空目标，账号模式和边界测试还需独立的空身份目录。达梦与 MySQL 使用相同入口，按上文切换驱动和连接配置。运行一次性 MySQL 回归的方法见[本机验证](../verify/README.md)。

```sh
PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_config
POWER_TEST_DATABASE=demo PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_native
POWER_TEST_DATABASE=business PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_native
POWER_TEST_BOUNDARIES=1 PYTHONPATH=services/api:tests/api:. python3 -B -m unittest test_database_boundaries
```
