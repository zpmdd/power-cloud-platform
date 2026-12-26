# 原生数据库恢复件核验

可用[交付与恢复记录单](../handover/record.html#recovery)记录实际备份时点、清单编号、恢复版本、各段用时和复核依据。记录单仅供填写和打印，不连接数据库。单次记录不能证明正式运行周期内的可用率。

本工具只读核验**已停止写入、单独恢复的库**，默认 MySQL，显式支持达梦。先由数据库管理员用对应引擎的备份和恢复工具，在隔离环境还原到空库或独立模式。业务和账号身份目录分开恢复。不要把工具指向正在使用的服务库，不要启动应用、建表、补录或升级待查库。用备份时配套的代码和驱动运行。

推荐顺序如下。

1. 停止所有写入，记录完整程序提交号、带时区的备份时点和数据库用途。账号模式要在同一停写窗口分别备份两库。
2. 从健康备份独立恢复出一套基准，核对来源、授权与原件，生成业务清单及需要的配对清单。将清单、时点、提交号和独立计算的文件摘要分开保管。不能只用待验件自身重制的清单证明未丢失记录。
3. 演练或恢复时，在另一套隔离环境还原待验件。在新的进程环境中只配置待验件，使用预留清单核验。所有核验通过后，另取运行副本进行登录、跨站权限、原件回读和业务续办演练。不要直接开放访问。

**保留站内活动的编号进度。** 备份时请另存 `activity_records` 的自增位置，恢复后先与备份时记录的值对照，再建立基准。MySQL 记录下一个自增值，达梦记录 `IDENT_CURRENT` 的当前值。达梦中，[事务回滚后已使用的编号可能没有对应行](https://eco.dameng.com/document/dm/zh-cn/pm/insertion-deletion-modification.html)，逻辑导入后也可能只保留到最后一行的编号。即使两次导入结果相同，仍需和备份时点核对。位置不符时保持隔离，交由数据库管理员核查备份与恢复方式，勿补造业务记录或覆盖原始清单。

## 连接配置

见[原生库连接约定](../database/README.md)。只使用受保护的进程环境注入配置。不要把口令、账号、连接串放入命令行、清单、日志或代码仓库。先核实指向隔离副本，使用只读凭据及核验所需的表、约束、索引和触发器元数据可见权限。

| 用途 | 变量前缀 | 使用条件 |
| --- | --- | --- |
| 本次核验的业务库 | `POWER_DB_` | 所有业务及双库命令 |
| 与业务库配套的身份目录 | `POWER_ACCOUNT_` | 双库命令 |
| 同时核对的第二份业务库 | `POWER_RESTORE_` | `verify --also-restore` |
| 当前时点的身份目录副本 | `POWER_CURRENT_ACCOUNT_` | `preflight --compare-current` |
| 当前时点的业务副本 | `POWER_CURRENT_DB_` | 另加 `--current-business` |

各前缀必须分别提供 `NAME`、`USER`、`PASSWORD`。按需提供 `HOST`、`PORT`。引擎由 `POWER_DB_DRIVER` 统一指定，默认为 `mysql`，达梦设为 `dm`。身份目录和第二份业务库默认沿用业务库主机与端口。两个当前时点副本分别沿用待验身份目录和业务库的主机与端口。不同驱动间不作直接对照。每次调用中的各库、各清单须相互独立；同名库经不同地址访问时须能确认实例不同。

以下命令从仓库根目录运行。示例中的环境变量仅作占位，均由保管方提供。文件输出必须使用未占用的新路径。返回码 0 表示本次核验或输出完成，1 表示核验或执行失败，2 表示命令参数错误。

## 业务清单

先把 `POWER_DB_*` 指向健康基准。每次输出都会再次读取独立会话，发现可见变化时中止。输入仍须全程停写。

```sh
python3 -B scripts/recovery/recover.py manifest -o "${BUSINESS_MANIFEST:?}"
```

核验时切换到待验业务副本。第二条命令可选，要求另配置 `POWER_RESTORE_*`，两份独立副本都须通过。

```sh
python3 -B scripts/recovery/recover.py verify -m "${BUSINESS_MANIFEST:?}"
python3 -B scripts/recovery/recover.py verify -m "${BUSINESS_MANIFEST:?}" --also-restore
```

清单记录驱动、业务模式、结构摘要和每张业务表的行数及 SHA-256。按主键次序和列序区分空值、整数、浮点数、文本与二进制，包含实际排序列、全部照片和附件。相同内容的物理行重排或统计信息更新不影响结果。结构、原件、操作和业务关联检查也必须通过。两份同样遗漏一整段数据的库可能仍互相一致，须与事先保管的清单对照。

## 账号模式的双库配对

配对清单绑定业务清单内容摘要、独立身份目录摘要、完整小写程序提交号和原备份时点。时点使用精确到秒的带时区文本，例如 `2026-11-01T08:00:00+08:00`。即使换算后代表同一时刻，核验时也要提供原始文本。备份时点与程序提交号都由保管方独立记录，程序不能从两份库反推它们是否来自同一停写窗口。

在生成业务清单的同一套健康隔离基准上执行。

```sh
python3 -B scripts/recovery/recover.py pair-manifest \
  --commit "${COMMIT:?}" --backup-time "${BACKUP_TIME:?}" -o "${PAIR_MANIFEST:?}"
```

还原到独立待验双库后，更换 `POWER_DB_*` 和 `POWER_ACCOUNT_*`。先检查配对，再同时核对两份预留清单。

```sh
python3 -B scripts/recovery/recover.py pair-verify \
  --commit "${COMMIT:?}" --backup-time "${BACKUP_TIME:?}" -m "${PAIR_MANIFEST:?}"
python3 -B scripts/recovery/recover.py preflight \
  --commit "${COMMIT:?}" --backup-time "${BACKUP_TIME:?}" \
  --business-manifest "${BUSINESS_MANIFEST:?}" --pair-manifest "${PAIR_MANIFEST:?}"
```

身份目录必须有账号、操作人和版本历史三张表，且用途标记、列、键和授权数据有效。核验所有历史版本、映射及版本连续性，兼容没有菜单列的六列版本表和未知的初始时间，不升级输入。若整个末版丢失但剩余记录仍然连续，须靠事前独立保存的配对清单识别。清单不输出逐人授权、口令材料、图片或连接信息。

### 恢复前对照当前授权

预检退出码 0 只说明所选检查执行成功。旧业务库与旧账号库可以同时符合旧清单，已撤销的访问权也可能随之恢复。未提供当前副本时，预检会说明缺少哪一项对照。发现账号、岗位或站点授权变化时，请保持隔离，按最新授权逐项复核。尤其要在运行副本验证已撤销的站点确实拒绝访问。不能从待验件重制清单来证明备份同窗或授权仍有效。

从当前时点另作一套停写备份，在隔离库还原并独立生成当前配对清单。把拟恢复的两库留在主配置，另用 `POWER_CURRENT_ACCOUNT_*` 配置当前身份目录副本。追加 `--compare-current` 即可比较启停、可用账号、岗位、账号与站点授权、菜单变化。另配 `POWER_CURRENT_DB_*` 和 `--current-business` 可核对档案与部门实际命中、有效站点和关联变化。比较方向始终是**当前到拟恢复**。

```sh
python3 -B scripts/recovery/recover.py preflight \
  --commit "${COMMIT:?}" --backup-time "${BACKUP_TIME:?}" \
  --business-manifest "${BUSINESS_MANIFEST:?}" --pair-manifest "${PAIR_MANIFEST:?}" \
  --compare-current "${CURRENT_PAIR:?}" --current-business \
  --current-point "${CURRENT_COMMIT:?}" "${CURRENT_TIME:?}" \
  --expect-current-pair-sha256 "${CURRENT_PAIR_SHA256:?}"
```

后两项可分别选用，按独立记录核对当前时点和当前配对清单文件的 64 位小写 SHA-256。只有同时提供当前业务副本才能比较部门范围。菜单变化只反映页面显示。授权差异是复核提示，工具只报汇总数量，不批准或撤销权限。恢复到旧时点可能重新启用已停用账号，上线前须另核后续撤权、账号关联、业务增量和未完成操作。

### 回退与重新切回

先保留最新的程序、双库和清单。按独立交接记录确认运行程序版本，命令行传入的提交号只能用于核对清单。用旧时点的配套程序和双库在隔离环境完成预检，另取运行副本验证登录、已撤权站点、待办和原件。缺少当前授权依据、结构无法对照或授权差异尚未核清时，保持隔离。

重新切回前再次停写，对账回退期间新增的业务记录和授权变化。使用新版配套的双库重做预检，再从实际入口验证授权与业务。不要单独替换某一库。

## 可选的只读导出件差分

此组命令不连接数据库，不执行导出内容，也不直接恢复到服务。仅对已封存、取消全部写权限位的同类型单文件逻辑导出件使用，例如 MySQL 的 `.sql` 或达梦的 `.dmp`。禁止使用数据库存储文件、日志、活动导出、分卷或不明来源文件。扩展名和摘要不能证明导出件来源与可导入性，仍须核实原生工具及备份记录。所有文件须单独保管，增量也可能包含原始业务数据。

```sh
python3 -B scripts/recovery/recover.py full "${FIRST_DUMP:?}" \
  --sha256 "${FIRST_SHA256:?}" -o "${BASE_DUMP:?}"
python3 -B scripts/recovery/recover.py delta "${BASE_DUMP:?}" "${SECOND_DUMP:?}" \
  --base-sha256 "${FIRST_SHA256:?}" --sha256 "${SECOND_SHA256:?}" -o "${PATCH_FILE:?}"
python3 -B scripts/recovery/recover.py restore "${BASE_DUMP:?}" "${PATCH_FILE:?}" \
  --sha256 "${SECOND_SHA256:?}" -o "${REBUILT_DUMP:?}"
```

每个摘要都取自独立保管的原生导出件记录。输出导出件须保留原后缀，增量使用 `.diff`。可依次追加多段增量，重建时逐段检查基线、顺序、块、长度、摘要及最终目标。输出只读，失败不发布、不覆盖。重建品仍要经原生工具恢复到独立空库，再执行上述逻辑核验。清单和增量的内置校验和只能帮助发现内容变化，不能代替独立可信保管。

## 本地隔离测试

使用独立依赖环境及已准备的 MySQL 测试镜像。

```sh
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py \
  python3 -B -m unittest discover -s scripts/recovery -v
```

仅覆盖本机虚构业务、独立测试库及合成只读导出件。正式恢复须另作对应引擎的实际备份、导入和权限验收。
