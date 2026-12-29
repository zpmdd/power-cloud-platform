# 电力云平台 · 组织与授权

本地虚构样例。业务档案与登录账号分开。预览均标注 `applied: false`，不会改变请求角色、站点范围、应用导航、下载权或导出权。另行[关联档案与本机账号](../../services/api/README.md#关联虚构账号与一站档案)后，档案启停及部门归属会参与服务端的实际访问范围核对。编辑目录岗位名、权限字符或草案不会扩大授权。

## 接口

前缀为 `/api/stations/{sid}/organization`。沿用统一入口的站点限制、JSON 和事务。演示模式由 `X-Demo-Role` 提供请求角色，独立身份模式由统一入口解析角色并限制站点。审核员和管理者只读。仅 `operator` 能试算、维护虚构部门、档案和角色及保存草案或菜单方案。菜单方案和部门电站草案各自返回独立回执，其他保存操作返回完整新目录。

| 方法和后缀 | 请求与响应 |
| --- | --- |
| GET 无后缀 | 本站快照，包含 stationId、fictional、applied、version、departmentEditing、departmentSorting、departmentCreatedAt、profileCreatedAt、roleCreation、menuLayoutEditing、stationDrafts、catalogArchive、ownerDepartmentId、departments、users、roles、menus、baseline、draft、savedAt、preview、loginActions、loginGuide |
| GET /catalog-archive/{group}/{id} | 按本站部门或角色原号查询留档和还原事件，按组织版号倒序 |
| PUT /catalog-archive/{group}/{id} | 仅运行员。单项提交 version、action、reason，返回完整新目录和本次 archiveEvent |
| GET /station-drafts/{departmentId} | 按当前站和本站部门稳定编号读取最新虚构选站草案及可核对范围 |
| PUT /station-drafts/{departmentId} | 仅运行员。提交 organizationVersion、version、coveredStationIds、stationIds，返回与 GET 同结构的新版本 |
| GET /departments | 部门数组。id、parentId、name、code、kind、enabled。按父子顺序排列，根的 parentId 为 null。可传 name、code、kind、enabled、archived |
| POST /departments/preview 或 /departments/{id}/preview | 试算新增或调整部门。返回当前组织版本和拟调整后的人员影响，不保存 |
| POST /departments | 确认新增，返回新目录和仅本次回执携带的 createdDepartmentId |
| PUT /departments/{id} | 确认调名、改码、调整类型、换上级或启停。返回新目录，原编号不变 |
| GET /users | 档案数组。可传 name、enabled、departmentId、roleId。部门按主部门或兼职命中该部门及其下级去重 |
| POST /users/preview | 试算新建虚构档案。返回与档案修改试算相同的字段，另有 `created: true`。userId 是预计编号，version 为当前站内版本 |
| POST /users | 确认新建，返回保存后的本站完整快照及 `createdUserId`。该编号仅随本次创建回执返回 |
| GET /users/{id} | id、name、enabled、primaryDepartmentId、otherDepartmentIds、roleIds |
| GET /roles 或 /roles/{id} | 角色数组或单项。id、code、name、scope、departmentIds、assignable、createdAt、displayOrder、permissions。displayOrder 是虚构档案独立设置的只读显示顺序，仅用于目录展示和排序。列表可传 name、code、assignable、createdFrom、createdTo、archived |
| POST /roles | 只收 version、name、code。新增本站虚构目录角色，返回完整新目录及仅本次回执携带的 createdRoleId |
| GET /menus | 树形目录的有序节点数组。id、parentId、name、sort、component、actions。actions 为动作标识到中文名称的映射。可传 roleId，仅保留角色的动作和上级目录。页面同级排序不改变目录 |
| GET /menu-layout | 本站虚构菜单方案，包含 stationId、fictional、applied、version、savedAt、nodes |
| GET /menu-layout/navigation | 已存方案的导航预览。可传一个非空的本站岗位编号 roleId。返回 stationId、fictional、applied、version、roleId、nodes |
| PUT /menu-layout | 仅运行员。提交当前菜单 version 和完整 nodes，成功返回与 GET 同结构的新方案 |
| GET /menu-layout/history | 按保存后的菜单版本倒序返回历史。每条含 stationId、fictional、applied、version、at、before、after |
| PUT /users/{id} | version、enabled 布尔值、roleIds 字符串数组。整体替换状态与角色分配。空数组撤销全部角色。停用角色可保留或撤销，不能新分配。可附 name、primaryDepartmentId、otherDepartmentIds，缺省时沿用原值 |
| POST /users/{id}/preview | 与用户 PUT 同体。只按已存方案比较该档案调整前后的动作、来源及原因，返回 userId、before、after、change、pending、addedPermissions、removedPermissions、stationId、version 和 applied |
| PUT /roles/{id} | version、name、code、assignable 布尔值。名称和权限字符在本站分别唯一。权限字符以英文字母开头，可含数字、下划线和短横线，限 32 位，转大写。仅作展示查询，不修改角色编号、动作或范围 |
| GET /history | 默认按 version 倒序返回人员、角色、草案历史。加 `?includeDepartments=true` 同时返回部门调整。可用 /users/{id}/history、/roles/{id}/history、/departments/{id}/history 查询单个站内对象 |
| GET /preview | 返回本站已存草案的影响，无草案时使用样例基准 |
| POST /preview | 传版本和完整方案，试算后返回预览，不写库 |
| PUT /draft | 传版本和完整方案，覆盖本站授权草案。仅保存，不发布 |

查询参数均可选，多条件取交集。name 和 code 忽略大小写按包含匹配，kind 为精确类型，布尔参数用 true 或 false。角色创建时间按东八区起止日期 YYYY-MM-DD 查询，含首尾两天。重复、空值和非法参数返回 400，无匹配返回空数组。

用户与角色名称限 1 至 24 个可见字符，请仅填写虚构名称。用户必须有一个本站启用的主部门，兼职部门不得重复、停用或与主部门重合。

本站授权方案含三个字符串数组。departmentIds 选定直接授权部门，roleIds 选定允许纳入本站的业务角色，userIds 仅记录个人直授提议。空数组有效。baseline 是固定的虚构基准，draft、savedAt 首次保存前均为 null。时间含东八区偏移。version 是本站部门、档案、角色和本站授权草案共用的整数版本。保存后加一，预览后其他人修改了档案也会造成提交冲突。

错误返回 `{"error":"原因"}`。400 表示字段、停用对象、重复项或无变更等问题，403 表示请求角色无权操作，404 表示站内对象或路径不存在，409 表示版本冲突，请重新读取快照并复核。

### 虚构导航预览，未发布

组织快照中 `menuLayoutEditing: true` 表示支持独立菜单方案。旧服务没有该标志时只使用原目录和按岗位筛选，编辑需升级服务。快照中的 `menus`、`GET /menus` 和 `GET /menus?roleId=…` 始终使用完整固定目录及原有岗位动作。保存只更新本站虚构方案。用户可在后台单独确认应用到本机工作台，界面重读已存的完整方案及导航结果，再按[本机账号菜单选择](../../services/api/identity/README.md#工作台菜单选择)过滤。按岗位预览的结果不会直接替换工作台。

初始菜单版为 1，`savedAt` 为 null，5 个组和 14 个入口全部启用，共 33 项动作。方案和历史中的节点含 `id, parentId, name, sort, component, actions, enabled`。名称、逻辑组件和动作由固定目录提供。所有方案、预览及历史均标记 `fictional: true`、`applied: false`。

1. 读取本站 `GET /menu-layout`。根组的 `parentId` 固定为 null，入口只能移到已有组，组可以为空。根组和每个组内的入口分别从 1 连续编号，包括停用节点。
2. 核对预计导航。停用组隐藏本组入口，保留各入口自己的启用状态。未指定岗位时，`roleId` 返回 null，显示所有可见入口的动作。指定本站岗位时仅保留该岗位拥有的动作，仍可检查已停分配岗位。没有动作的入口、没有可见入口的组都会隐藏。预览的 `nodes` 使用原菜单字段，不带 `enabled`，保留方案次序号。无匹配时返回空数组。
3. 确认后提交 `PUT /menu-layout`，只传菜单的 `version` 和 `nodes`。节点必须各出现一次，每个对象只含 `id, parentId, sort, enabled`，次序为正整数，启用状态为布尔值。传输顺序任意，返回时按序排列，每组后紧跟本组入口。没有实质变化、缺项、重复、层级或次序错误返回 400。无权返回 403，本站查无指定岗位返回 404，版本冲突返回 409，需重读再核对。
4. 以虚构样例复验时，可将 `daily` 调到 `work` 第一位，原两项顺延，`monthly` 在 `energy` 内排第一位。停用 `energy`，日报填报员仍能在巡检管理预览日报的查看与填报，不能导出，月报隐藏。再停用日报后，该岗位的巡检管理组也会隐藏。

启动只增建 `organization_menu_layouts`，没有保存记录时不写默认行。每次确认只追加本站一条菜单历史，版本加一，保存完整的调整前、后节点，`at` 与该版 `savedAt` 一致。组织版本、授权草案及组织调整历史保持原值。要回用旧版，请选取历史的 `before` 或 `after`，先按当前岗位预览，再提取四项可写字段并用当前菜单版本确认。原历史保留，恢复初始方案也会生成新版本。

### 维护本站虚构部门

目录中 `departmentEditing: true` 表示服务支持部门维护。缺少该标志时，页面仍可查询、查看成员及试选，编辑需升级服务。新增和调整的试算、确认均需要以下六个字段。支持排序时可另传 `sort`。示例使用虚构资料。

```json
{
  "version": 1,
  "name": "虚构机动组",
  "code": "TEAM_2-A",
  "kind": "班组",
  "parentId": "S1-PRD",
  "enabled": true
}
```

- 名称去首尾空白后为 1 至 24 个可见字符。同一上级下名称不能重复，移动时也检查。不同上级允许同名。类型可选项目部、部门、班组。
- 类别编码以英文字母开头，后续允许英文字母、数字、下划线、短横线，共 1 至 32 位，存为大写。新增和改码须在同一业务库内查重，包括停用部门和未编辑站点。两个虚构站点原有的六组同码保留，原节点沿用旧编码时可修改其他字段。改码后若原编码仍被占用就不能取回。冲突返回 400，不提供其他站点的详情。人员和方案始终按本站稳定编号引用。
- 根只读。上级必须为本站启用部门，不能是自身或其下级。行内新增下级会预选该行，仍可在原表单另选上级。子树整体随迁，接口按父先子后的树序返回，原同级顺序不变，新增或迁入的节点排在该上级的现有子节点之后。
- 组织快照中 `departmentSorting: true` 表示支持同级排序。可传 `sort` 为 0 至 9007199254740991 的整数，省略沿用原值，传 `null` 清空。只在部门管理列表内按同级升序展示，未设排序的排在同级末尾，同值保留原相对顺序。筛选和折叠不会重编号。旧档案不从树的位置推定排序。
- 组织快照及保存回执的 `departmentCreatedAt` 按部门编号列出能确认的首次登记时刻。仅使用本站对应创建版本、编号一致、标明新增且原记录为空的部门历史。创建时间随确认记录生成，不能在表单中修改。初始样例及无登记依据的档案留空，后续修订不补写日期。
- 不提供删除。只有没有下级、主兼职档案引用（含停用人员）、管理部门引用、角色范围、基准或已存草案引用的节点才能停用。允许重新启用。若历史目录含停用上级，成员筛选保留结构，授权计算跳过停用节点，仍按下级自身启用状态计算。

试算返回 `stationId, version, applied: false, created, departmentId, before, after, users`。新增时 `before` 为 null，预计编号为站号加 `-DV` 和保存后的站内版本，例如 `S1-DV2`。试算不占号。将同一份已存草案（无草案时用基准）分别应用到原树和拟改树，逐人比较预计结果。仅返回来源、命中角色、动作或原因有差异的人员，沿用下文的完整影响结构。只变来源或原因时，动作仍标记为 `unchanged`。保存后目录内的 `preview` 则在新树上比较基准和已存草案。

确认时重新检查版本、名称、编码、引用和影响。同站版本过期返回 409。若其他站已经占用拟用编码，须换码后再试算。未收到确认回执时先读取目录及对应部门历史，按站点、预计编号、版本和调整结果核对。部门调整保留原有人员、角色、草案及 `savedAt`，不发布权限。

### 新增本站虚构人员档案

仅运行员可试算和确认。两次 POST 均只接受以下六项，全部必填。示例使用虚构名称和部门。允许同名，按本站档案编号区分。新分配的角色必须可选。兼职部门和角色均可为空数组，返回顺序以目录为准。

```json
{
  "version": 1,
  "name": "虚构示例甲",
  "enabled": false,
  "primaryDepartmentId": "S1-RUN",
  "otherDepartmentIds": [],
  "roleIds": []
}
```

试算不保存、不占号。按已存草案或样例基准计算新档案的预计动作，`before.reason` 为“未建档”，此前的部门来源、角色和动作均为空。确认后站内版本加一，编号为站号、`-PV` 和保存后的版本，例如 `S1-PV2`。版本过期或预计编号已存在均返回 409。新建档案不会创建登录账号。档案角色试算和选站草案不发布授权。若档案已关联账号，启停档案可能影响登录，调整主部门或兼职部门可能影响可访问的站点。

核对回执时检查站点、保存后的版本、`createdUserId` 与预览的 `userId`，再按编号核对姓名、启停、主兼职部门及角色。没有收到回执时先读本站历史和目录。按预期版本、编号及 `after` 内容确认是否已创建，避免用新版号重复新建同名档案。

## 目录只读字段与本地虚构清单

组织快照和保存回执的 `profileCreatedAt` 按虚构档案编号提供可核实的首次登记时间。编号中的版本只用于定位历史。必须匹配本站、本条档案及其新增版本，且当时明确为新建、原档为空，才取该条历史带时区的 `at`。初始样例和无确切记录的留空。菜单没有逐项建档时间，方案保存时间只描述整份方案。

角色目录的 CSV 在本地生成，只取当前页的内置虚构称呼。分配状态列可见时，清单沿用该列的启用、停用文字。自填的非内置名称略过，页面显示略过数量。目录没有独立的角色显示顺序值，清单保留页面排列，不生成序号。导出不请求其他接口。

## 部门电站草案

组织快照的 `stationDrafts: true` 表示支持按部门保存虚构选站记录，仅供核对。旧服务没有该标志时只能临时试选，不应显示为无记录。所属部门只读，选站不改变归属、组织版本、角色或实际访问范围。本站授权草案、`POST /preview` 和 `PUT /draft` 仍独立，均不从这里取值。

GET 和 PUT 均不带查询参数。回包的 `stationId`、`departmentId` 对应路径，`fictional: true`、`applied: false` 固定。`organizationVersion` 为当前组织目录版本，`candidateStationIds` 与本次 `GET /api/stations` 使用同一目录规则，只查询本站部门。

| 回读 | 含义 |
| --- | --- |
| `version: 0, savedAt: null, partial: false, draft: null` | 本站该部门尚无记录。可明确保存空首版 |
| 正版本、`partial: false` | `draft.coveredStationIds` 是保存时核对的站号，`draft.stationIds` 是其中的勾选项。空数组表示当时已存为空。新候选未在旧覆盖内时，上版没有提供该项 |
| 正版本、`partial: true` | 原覆盖中有站当前未提供。只返回当前可见的覆盖和勾选项，即使勾选数组为空也无法判定原件为空，禁止覆盖 |

PUT 只接受接口表所列四项。两个版本均取自本次 GET。覆盖数组须包含全部当前候选，勾选数组为其子集，均不得重复。按集合比较，筛选、排序不会缩小保存范围。仅启用部门可保存。字段无效或无变化返回 400，版本或范围不符、原件不完整返回 409。重新读取核对后再决定是否调整，不自动重发。

保存只在 `organization_station_drafts` 按站号、部门号追加下一版，`savedAt` 为服务端东八区时间。可按原路径再次 GET 核对回执。既有部门不补记录。业务变更标签为“保存部门电站草案”，不记录覆盖或勾选明细。

## 当前登录权限与草案预计

权限说明仅覆盖已获授权站点内的设备登记、生产方案以及生产申请与工单。同站三种角色读取同一份说明，后台按当前请求角色显示，站点列表取自工作台。业务接口仍会检查身份、站点、单据状态及版本，不使用组织快照进行鉴权。

- `loginActions` 保留按 `operator`、`reviewer`、`manager` 分组的设备登记和生产工单动作数组。
- `loginGuide.version = 2` 标识权限说明第 2 版，适用于支持生产方案版本管理、清单导出与工单 CSV 导入的服务。它与本站组织修订号、方案版本、工单版本相互独立。`loginGuide.productionPlans[角色]` 是生产方案动作标识到中文名称的映射。`loginGuide.dispatchImportAction` 指向原有的 `production.assign`，后台仅在当前登录角色拥有该动作时显示工单导入说明。
- 旧服务缺少 `loginGuide` 或版本无法识别时，只显示原有设备登记和生产工单说明，不推断 CSV 导入能力。若连 `loginActions` 也缺少，提示到业务页核对。新增说明不进入虚构岗位、预览和历史，不对已存的预计结果补算。

| 业务动作 | 运行员 | 审核员 | 管理者 |
| --- | --- | --- | --- |
| 查询台账、查看详情、导出本站登记现值 `device.list`、`device.read`、`device.export` | 可 | 可 | 可 |
| 修订、预检及导入已有设备资料 `device.update`、`device.import` | 可 | — | — |
| 查询生产方案和版本历史、按筛选导出方案清单 `production.plan.read`、`production.plan.export` | 可 | 可 | 可 |
| 新增和修订生产方案 `production.plan.create`、`production.plan.update` | 可 | — | — |
| 查看生产预审申请和工单 `production.read` | 可 | 可 | 可 |
| 直接下达，含下载工单 CSV 样表、预检和确认导入 `production.assign` | 可 | — | — |
| 调整未执行工单日期 `production.reschedule` | 可 | — | — |
| 提请执行前预审、退回后重提 `production.request` | 可 | — | — |
| 执行前预审通过或退回 `production.preapprove` | — | 可 | — |
| 执行填报、退回后补交 `production.execute` | 可 | — | — |
| 执行后审核归档或退回 `production.review` | — | 可 | — |

设备样表包含本站登记现值，下载和附件下载分开。生产方案维护不创建工单。生产方案清单由 `GET /production/plans/export` 按当前筛选导出。工单 CSV 样表和导入使用 `GET`、`POST /production/dispatch/import`，预检不写入，确认后直接下达，不走可选执行前预审。另行提请预审时，通过后生成工单。执行后审核处理已提交的结果。生产与巡检分别流转，详见[生产计划任务](../production/README.md)。

草案使用虚构岗位。资产管理员可预览设备资料维护、导入和导出。运行观察员可预览设备导出与生产查询。生产任务执行员可预览生产下达、调期、提请和执行，生产任务审核员可预览执行前预审与执行后审核。两个新岗位都可查看生产申请及工单，默认未分配。分配、停用或改名都不会绑定登录角色。多个虚构岗位可合并试算，不能据此推断登录身份能兼任多个角色。

## 历史与升级

启动增建 `organization_departments`，未确认过部门调整的站点沿用原六个虚构部门。首次保存后按站存放整树和共同组织版本。树、版本、历史与操作记录在同一事务内提交。已维护目录的站点通过版本检查阻止旧服务按原六部门写回组织状态。旧服务无法正确读取新目录，回退请使用升级前的整库快照。

部门历史含 `kind: "department"`、稳定编号 `subjectId`、布尔值 `created`、原部门 `before`（新建时为 null）、确认后部门 `after` 以及保存前的完整试算 `impact`。保存时的 `labels` 记录涉及的上级、子树、受影响人员和授权来源名称。新产生的人员调整也保留调整前后的主、兼职部门名称。旧历史缺少对应标签时只按稳定编号核对，不用当前名称补写。

新建历史沿用 `kind: "user"`，另有 `created: true`，`subjectId` 为分配的编号。数据库中的 `before` 为 `null`。为兼容原界面，查询时返回占位对象，含 `exists: false`、同一编号、名称“未建档”、`enabled: false`、空主部门和两个空数组，表示此前没有档案。后续修订保留真实的前后值，不带创建标记。

沿用 `organization_state`、`organization_role_settings` 和 `organization_history`。初始化保留旧档案、版本和已存草案，不补造历史。若新增岗位的默认名称或权限字符与已有自定义值重复，只给新岗位的冲突字段加后缀并记住该值。草案按稳定编号匹配，不自动勾选新增岗位。当前预览按最新目录计算，已选的资产管理员和运行观察员可显示新增动作。

每次保存和历史写入共用同一事务。试算、冲突和失败不新增记录。历史记录含 stationId、version、at、kind（user、role、draft 或 department）、subjectId、before、after、labels、impact、applied。首次保存草案时 before 为空。labels 保留当时的角色、用户或部门名称。档案的 impact 记录按修改前版本试算的影响。新保存的草案另含 `forecast` 数组，每项冻结当时的 userId、name、permissions、reason。后续改名或调岗不会改写旧记录，缺少 forecast 的历史仍按原选择回看。

## 新增虚构目录角色

完整快照中 `roleCreation: true` 表示服务支持新增。仅在原目录维护条件满足时提交，旧服务缺标志时沿用原查阅和修改。示例请求为 `{"version":3,"name":"虚构资料岗","code":"demo_index"}`。名称和权限字符沿用修改时的格式与本站唯一规则，字符保存为大写。

新增与组织版本、调整历史共用一次事务。服务以站号、`-RV` 和创建后的组织版次生成稳定编号，创建时间取服务端东八区时间。示例在组织第 3 版新增后，目录为第 4 版，`createdRoleId` 为本站的 `-RV4` 号，`applied` 仍为 `false`。按此编号查询单项和历史，后续改名、改字符都保留原号及创建时间。未取得回执时先重读目录及对应版本历史，核对站号、编号和首版内容。

新定义带 `catalogOnly: true`，初始 `assignable: false`、`displayOrder: null`、`scope: "CUSTOM"`、`departmentIds: []`、`permissions: []`。此空范围显示为“未配置”。不复制岗位、不绑定人员、不自动列入授权草案，不创建账号或发布权限。后续修改仍按原角色修改接口办理。

创建记录使用 `kind: "role"`、`created: true` 和同号 `subjectId`，历史原件 `before` 为 `null`，`after` 保留含 `catalogOnly: true` 的完整首版。为兼容原界面，读取时将创建前一栏显示为同号 `exists: false` 的“未创建”占位。修订历史仍保留实际前后值。当前目录按本站创建原件还原自建定义，再按稳定编号套用当前名称、字符和新分配开关。旧记录缺少明确来源标识时不推断为自建。沿用原表，无需迁改或补写内置角色。

## 虚构目录单项留档与原号还原

完整目录和目录写回执保留所有部门、角色、人员及预览。顶层 `catalogArchive` 含 `supported: true` 和 `departments`、`roles` 两个状态数组，分别与完整数组同序同号。每行有 `id`、`archived`、`lastVersion`、`blockedBy`。无事件时版号为 `null`。只有末次事件为留档时 `archived` 才为真。限制原因以中文数组列出，空数组仍须遵循原维护条件。旧服务未提供标志时不推算状态。

部门和角色列表默认或 `archived=false` 返回现行项，包含未留档的停用项。`archived=true` 仅列留档项。完整目录用于原号查询、历史、层级和查重。留档项不能普通修改、启用、新分配、用作上级或新引用。留档下级仍计入父级的下级关系。

- `group=departments` 仅限已停用的非根叶部门。直接上级须在现行目录且启用。主兼职档案（含停用）、本站管理部门、角色范围、样例基准、已存授权草案均不能有引用。独立部门电站草案只核有无记录，即使存为空也不能留档。
- `group=roles` 仅限创建原件明确的本站 `catalogOnly: true` 目录角色，须已停止新分配、动作和自定义部门范围均为空，且没有人员、基准或已存草案引用。内置角色、来源未确认的角色和人员档案不支持此操作。

PUT 仅收当前组织 `version`、`action`（`archive` 或 `restore`）及 `reason`（去首尾空白后 1 至 200 字）。两种方向都复核依赖，还原须与最近留档的全部原值一致，沿用原号、原父和最后修订值，仍停用或停止新分配。字段无效返回 400，本站无该对象返回 404，版本、方向、原件或依赖冲突返回 409。

事件 GET 返回 `stationId, fictional: true, applied: false, version, group, id, events`，外层版本为当前组织版，未留档过的原号返回空数组。每个事件含 `group, id, version, action, at, reason, item, parentPath`，记录当次新组织版、东八区时间、当时的完整原行及从根至直接上级的 `{id,name}` 路径，角色路径为空。PUT 回执的 `archiveEvent` 只随本次返回。应按原号重读完整目录和事件，核对同版、方向和原值。结果待核对时不自动重发。

同一事务推进组织版本并向 `organization_catalog_events` 追加一条记录。普通调整历史仍只返回原有类型，版号可能间隔。原件、岗位设置和各类草案均保留。首次初始化不补历史。开始使用留档后，写端须同步升级。

## 如何解读影响

- 预览用同一批当前档案分别计算基准与拟定方案。管理部门取运行一组。生产项目部的直接授权由其下级继承，主部门和兼职部门的有效授权来源取并集。停用部门不参与。
- 数据范围 ALL、SUBTREE、SELF、CUSTOM 分别代表全部、本级及以下、本级、指定部门。逐角色检查管理部门是否在范围内，再与角色限站名单、部门授权取交集。只有匹配角色的站点动作才会合并。组织管理动作单列在菜单查询中。停用人员不产生站点动作。
- 角色限站和个人提议是样例设计。个人直授规则待确认，勾选只标记 pending，不计入动作。仅比较站点动作的变化，来源变化但动作相同计入 unchanged。
- 预览含 stationId、version、applied、departmentSources（各部门的直接和继承来源编号）、counts（added、removed、changed、unchanged 人数）、users。每人含 userId、pending、change、addedPermissions、removedPermissions、before 和 after。前后两项各含 sourceIds、roleIds、permissions 与未命中的 reason。

## 复验

目录状态展示可单独用内存虚构记录核对，不连接数据库，也不调用办理接口。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest -v modules.organization.test_role_creation.CatalogArchiveDisplayTest.test_current_and_retained_rows_keep_original_order_and_versions
```

虚构自测请使用独立数据库，默认使用 MySQL，使用达梦时设置 `POWER_DB_DRIVER=dm`。操作见[验证说明](../../scripts/verify/README.md)。

部门电站草案可独立用内存虚构样例核对。甲部门保存空首版，乙部门保存本站，甲部门再改选本站。甲、乙分别读回第 2、1 版，组织版本不变。

```sh
PYTHONPATH=services/api:. python3 -B -m unittest -v modules.organization.test_station_drafts.StationDraftTest.test_empty_and_selected_departments_keep_independent_versions
```

在统一入口注册模块并初始化全新样例库后，以运行员读取 `GET /api/stations/S1/organization`，确认 version 为 1。以下两次请求传入相同的 JSON。

```json
{
  "version": 1,
  "departmentIds": ["S1-PRD", "S1-DATA"],
  "roleIds": ["S1-R-OPS", "S1-R-LEAD", "S1-R-VIEW", "S1-R-REVIEW", "S1-R-ASSET", "S1-R-LEGACY"],
  "userIds": ["S1-U07"]
}
```

1. 对 `/preview` 发 POST。试算中小岚拟新增本站动作，小禾拟减少日报和月报导出但仍能查看。小宁已停用，个人提议待确认。再次读取快照，draft 仍为 null。
2. 对 `/draft` 发 PUT。保存后版本为 2，重新读取及重复初始化后仍可见草案。重复提交版本 1 应返回 409。
3. 对 `/users/S1-U01` 发 PUT，传 `{"version":2,"enabled":false,"roleIds":["S1-R-OPS"]}`。预览按停用后的档案重算，版本为 3。换为管理者写入应返回 403。
4. 运行员读取 S2 仍返回 403。管理者可以读取 S2，其独立草案仍为 null。真实身份接入、跨站统一人员库、工作台导航发布和正式授权发布均不在本模块内。


再用全新样例库核对调岗与历史。

1. 向 `/users/S1-U01/preview` 发 POST，传 `{"version":1,"name":"小朵","primaryDepartmentId":"S1-DATA","otherDepartmentIds":[],"enabled":true,"roleIds":["S1-R-OPS"]}`。期望 change 为 removed，GET /history 仍为空数组。
2. 将同一请求体 PUT 至 `/users/S1-U01`，期望版本 2。查询 `/users?name=小朵&departmentId=S1-DATA&roleId=S1-R-OPS&enabled=true` 命中一人。旧版本重试应返回 409。
3. PUT `/roles/S1-R-OPS`，传 `{"version":2,"name":"样例填报岗","code":"DAILY","assignable":false}`。原分配保留，新分配失败。GET /history 应为两条，用户调整中的角色名称仍是变更前的“日报填报员”。

在全新样例库中打开用户管理，给运行一组的虚构档案试选资产管理员和生产任务执行员，核对草案预计中的设备导入、生产预审申请和执行。换成生产任务审核员时，预计动作改为查看生产申请和工单、执行前预审、执行后审核及查看电站。保存档案后到电站授权取消该岗位的勾选，确认预计动作消失。保存草案，核对调整历史和当前登录权限。若沿用旧草案，先将新增岗位加入候选角色并保存后再试算。
