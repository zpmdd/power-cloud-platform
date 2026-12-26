# 电力云平台扩展业务 HTTP 回归

所有站点、角色和业务数据均为本地虚构样例。使用 Python 3.9 或以上版本，在仓库根目录执行。请先按[验证手册](../../scripts/verify/README.md)准备 MySQL 驱动、本机 Docker 和镜像。

```sh
# 独立运行扩展业务用例
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B tests/api/test_extended.py

# 单独复跑按月填报
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B tests/api/test_extended.py ExtendedTest.test_checklist_template_snapshot_and_final_lock

# 包含基础接口、业务联动与扩展业务的完整回归
PYTHONPATH=services/api:tests/api:. python3 -B scripts/database/isolated.py python3 -B -m unittest discover -s tests/api -v
```

每个用例使用独立的服务进程、回环端口和临时 MySQL 库，复用 `test_http.py` 的启动和清理逻辑。需要服务自身的 `modules.REGISTRY` 挂载下表模块以及所依赖的 `defects` 等模块。未挂载时对应用例会失败。

## 核对内容

每项均检查 operator 和 reviewer 访问 S2 时返回 403，并以 manager 对比场景执行前后的 S2 查询结果。对可修改的业务，在 S1 检查角色限制和版本冲突，拒绝后回读详情、历史或列表。两票档案只读，检查拒绝修改和附件归属。

| 模块 | 核对的业务结果 |
| --- | --- |
| organization | 预览不保存，草案与基准分离，保存后演示角色的站点范围不变。 |
| terminals | 编号去重、启停确认、筛选与 CSV 一致，名称按文本导出，备注不导出。 |
| metering | 发电量沿用日报，其他读数和上网计划独立修订，核对历史、实报零值、空值及年度区间汇总。 |
| assessments | 金额按整数分，审核确认留痕，重复操作不增加奖惩合计。 |
| standards | 更新标准后方案仍引用旧版，主动改绑才切换版本，已派巡检任务保持不变。 |
| knowledge | 来源须为本站已归档缺陷，整批共享与取消时核对跨站、版本冲突及原工单完整性。 |
| training | 签到与评价、月度人次、虚构图文附件，证件复审日期、人员去重与分组统计。 |
| equipment | 事件退回补报、评估结案。工器具校验周期覆盖闰年和月末，日期清空后保留历史。 |
| tickets | 档案查询、附件下载响应头、PDF 页数、单页预览及无效页码。仅检查接口返回的文件结构和内容，未验证阅读器排版。 |
| checklists | 目录修改后草稿沿用原模板。提交须完整，提交后锁定并可重启回读。 |

标准输出每条通过用例一行 JSON，含模块、用例、HTTP 状态码计数和关键结果。标准错误输出 unittest 详情。整批成功须进程退出码为 0 且预期用例全部显示 `ok`。
