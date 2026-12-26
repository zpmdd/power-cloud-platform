# 电力云平台 HTTP 回归

在仓库根目录使用 Python 3.9 或以上版本运行。请先按[验证手册](../../scripts/verify/README.md)准备 MySQL 驱动、本机 Docker 和镜像。所有站点、角色及业务数据均为虚构样例。

运行常规回归，或用脚本名选择一组。请先确认未设置 `POWER_TEST_DATABASE` 和 `POWER_TEST_BOUNDARIES`。

```sh
# 常规回归
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B -m unittest discover -s tests/api -v
# 基础接口
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B tests/api/test_http.py
# 业务模块联动
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B tests/api/test_modules.py
```

常规 HTTP 测试使用回环地址、动态端口和隔离的临时 MySQL 库。持久化测试用同一临时库重启服务。配置测试可在进程内独立运行。用例结束时清理本次创建的临时文件和进程。

实际服务默认连接 MySQL，也支持达梦。指定空库的业务和边界测试默认跳过。按[数据库手册](../../scripts/database/README.md#复验)逐项启用，每次使用新的独立空库和配套驱动。测试会写入虚构记录，不要指向已有业务库或账号库。

| 范围 | 关键断言 |
| --- | --- |
| 电量与报表 | 两站三个月的逐日合计、月计划、CSV 逐行比对和空月份。修订只改变目标日及相应汇总，并写入东八区时间、操作角色、原因、版本与前后值。 |
| 巡检审核 | 直接归档、退回补充后归档、过期版本、归档后禁止操作、历史回读及不同任务互不影响。 |
| 访问范围 | 默认角色和三种演示角色的站点列表，设备详情、文本附件、导出、跨站读写及角色限制。 |
| 冲突与错误 | 同版本并发修订仅一条成功，版本冲突返回 409。无效 JSON、错误字段和权限不足等请求不得改变业务数据或增加操作历史。 |

## 业务模块联动

`test_modules.py` 使用服务本身的 `modules.REGISTRY`，六个模块均需在服务入口注册。测试通过公共 HTTP 接口准备虚构数据。未挂载的路由会使对应用例失败。可单独运行 `PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B tests/api/test_modules.py ModuleTest.test_station_access` 验证六个模块的站点访问范围。

| 模块 | 交叉核对内容 |
| --- | --- |
| reports | 从日报独立汇总月报、年报、逐月累计和完成率，修订后核对变化。分别验证 30 天实报零值与整月缺报。 |
| defects | 按台账设备匹配类别，核对报缺、退回、补报、归档、历史及分类统计，检查设备告警保持原状。 |
| assets | 对照设备清单、区域树、型号、部件与筛选统计，验证相对点位锁定、移动、重启回读和清除。 |
| inspections | 从站点任务派单，以派单日、方案筛选。对照原始历史，区分当前退回状态、曾退回任务数与累计退回次数。 |
| safety | 按实际检查日和发现日核对跨年 ISO 周报，按复查操作月核对整改次数及期初、期末未销号数。关联隐患未销号时禁止归档检查。 |
| production | 验证执行月份、逐项填报类型、审核时禁止改填、历次结果及维护查询。核对生产工单与巡检任务相互独立。 |

## 结果与证据

`unittest` 将进度和失败详情写到标准错误。每个通过的用例向标准输出写一行 JSON，包含用例名、实际 HTTP 状态码计数和关键结果。可用标准输出重定向单独保存证据。整批通过以进程退出码为零且所有用例显示 `ok` 为准。

单独复跑并发修订用例可执行 `PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B tests/api/test_http.py ApiTest.test_competing_revisions`。本机的 `X-Demo-Role` 只用于演示角色切换，回归结果仅覆盖该演示模型。
