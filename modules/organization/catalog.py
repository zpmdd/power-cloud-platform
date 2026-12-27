"""虚构站内组织与岗位目录。编号用于关联业务档案，不是登录身份。"""
import re

from domain import check


# 只描述已获授权站点内的设备登记与生产任务。业务接口独立校验角色、状态和版本。
_DEVICE_VIEW = "device.list device.read device.export"
_DEVICE_EDIT = "device.update device.import"
_PRODUCTION_VIEW = "production.read"
_PRODUCTION_RUN = "production.assign production.request production.reschedule production.execute"
_PRODUCTION_REVIEW = "production.preapprove production.review"


def name(value):
    check(isinstance(value, str) and value.isprintable() and 1 <= len(value.strip()) <= 24,
          400, "虚构名称须为 1 至 24 个可见字符")
    return value.strip()


def code(value, label):
    check(isinstance(value, str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,31}", value),
          400, label + "以英文字母开头，限 32 位字母、数字、下划线或短横线")
    return value.upper()


def login_actions():
    """供界面按当前请求角色显示，不读取草案、档案或可修改的角色字符。"""
    return dict(
        operator=f"{_DEVICE_VIEW} {_DEVICE_EDIT} {_PRODUCTION_VIEW} {_PRODUCTION_RUN}".split(),
        reviewer=f"{_DEVICE_VIEW} {_PRODUCTION_VIEW} {_PRODUCTION_REVIEW}".split(),
        manager=f"{_DEVICE_VIEW} {_PRODUCTION_VIEW}".split(),
    )


def login_guide():
    """生产方案的登录说明独立于工单和虚构岗位。CSV 导入沿用直接下达动作。"""
    read = {"production.plan.read": "查询生产方案和版本历史",
            "production.plan.export": "按筛选导出方案清单"}
    maintain = {"production.plan.create": "新增生产方案", "production.plan.update": "修订生产方案"}
    return dict(
        version=2,
        productionPlans=dict(operator={**read, **maintain}, reviewer=read.copy(), manager=read.copy()),
        dispatchImportAction="production.assign",
    )


def departments(sid):
    def department(code, parent, name, kind, enabled=True):
        return dict(id=f"{sid}-{code}", parentId=f"{sid}-{parent}" if parent else None,
                    name=name, code=code, kind=kind, enabled=enabled)

    return [
        department("HQ", None, "运营中心", "中心"),
        department("PRD", "HQ", "生产项目部", "项目部"),
        department("RUN", "PRD", "运行一组", "班组"),
        department("FIELD", "PRD", "巡检二组", "班组"),
        department("DATA", "HQ", "数据管理部", "部门"),
        department("PREP", "DATA", "筹备组", "班组", False),
    ]


def roles(sid):
    def role(code, name, scope, day, display_order, permissions, assignable=True, custom=()):
        return dict(id=f"{sid}-R-{code}", code=code, name=name, scope=scope,
                    departmentIds=[f"{sid}-{dept}" for dept in custom],
                    displayOrder=display_order, createdAt=f"2026-10-{day:02}T09:00:00+08:00",
                    assignable=assignable, permissions=permissions.split())

    return [
        role("OPS", "日报填报员", "SELF", 1, 10,
             "station.read device.list device.read file.preview daily.read daily.edit monthly.read"),
        role("LEAD", "巡检主管", "SUBTREE", 2, 20,
             "station.read device.list device.read inspection.assign inspection.read"),
        role("VIEW", "运行观察员", "ALL", 3, 30,
             f"station.read {_DEVICE_VIEW} daily.read monthly.read inspection.read {_PRODUCTION_VIEW}"),
        role("DATA", "报表导出员", "CUSTOM", 4, 40,
             "station.read daily.read daily.export monthly.read monthly.export", custom=("RUN",)),
        role("REVIEW", "巡检审核员", "SELF", 5, 50,
             "station.read device.list device.read inspection.read inspection.return inspection.archive"),
        role("ASSET", "资产管理员", "ALL", 6, 60,
             f"station.read {_DEVICE_VIEW} file.preview file.download {_DEVICE_EDIT}"),
        role("SYS", "组织维护员", "ALL", 7, 70,
             "user.read user.write user.roles role.read menu.read dept.read grant.read grant.dept grant.role"),
        role("LEGACY", "原值守岗", "ALL", 8, 80, "station.read daily.read", assignable=False),
        role("PROD", "生产任务执行员", "ALL", 9, 90,
             f"station.read {_PRODUCTION_VIEW} {_PRODUCTION_RUN}"),
        role("PROD_REVIEW", "生产任务审核员", "ALL", 10, 100,
             f"station.read {_PRODUCTION_VIEW} {_PRODUCTION_REVIEW}"),
    ]


# 菜单组件为逻辑标识。只列样例岗位动作，不驱动应用导航。
MENUS = [
    ("system", "组织与授权", [
        ("users", "用户管理", "organization/users",
         {"user.read": "查看用户", "user.write": "维护状态", "user.roles": "分配角色"}),
        ("roles", "角色管理", "organization/roles", {"role.read": "查看角色"}),
        ("menus", "菜单管理", "organization/menus", {"menu.read": "查看菜单树"}),
        ("departments", "部门管理", "organization/departments", {"dept.read": "查看部门"}),
        ("grants", "电站授权", "organization/grants",
         {"grant.read": "查看来源", "grant.dept": "拟定部门授权", "grant.role": "拟定角色范围"}),
    ]),
    ("resources", "站点与设备", [
        ("stations", "站点列表", "stations", {"station.read": "查看电站"}),
        ("assets", "设备台账", "assets",
         {"device.list": "查询台账", "device.read": "查看详情",
          "file.preview": "预览附件", "file.download": "下载附件"}),
        ("register", "设备登记资料", "devices",
         {"device.update": "维护已有设备资料", "device.import": "预检并导入设备资料",
          "device.export": "导出本站设备登记现值"}),
    ]),
    ("energy", "电量管理", [
        ("daily", "生产日报", "daily",
         {"daily.read": "查看日报", "daily.edit": "修订日报", "daily.export": "导出日报"}),
        ("monthly", "生产月报", "reports", {"monthly.read": "查看月报", "monthly.export": "导出月报"}),
    ]),
    ("work", "巡检管理", [
        ("plans", "巡检方案", "plans", {"inspection.assign": "下达巡检"}),
        ("tasks", "巡检审核", "tasks",
         {"inspection.read": "查看巡检", "inspection.return": "退回巡检", "inspection.archive": "归档巡检"}),
    ]),
    ("production", "生产计划任务", [
        ("production-requests", "执行前预审", "production/requests",
         {"production.request": "提请或重提生产任务预审", "production.preapprove": "生产任务执行前预审（通过或退回）"}),
        ("production-tasks", "生产任务", "production/tasks",
         {"production.read": "查看生产申请和工单", "production.assign": "直接下达生产任务",
          "production.reschedule": "调整未执行工单日期", "production.execute": "提交或补交生产执行结果",
          "production.review": "生产任务执行后审核（归档或退回）"}),
    ]),
]


def menus(permissions=None):
    nodes = []
    for order, (group, title, entries) in enumerate(MENUS, 1):
        children = []
        for seq, (code, name, component, actions) in enumerate(entries, 1):
            visible = {k: v for k, v in actions.items() if permissions is None or k in permissions}
            if visible:
                children.append(dict(id=code, parentId=group, name=name, sort=seq,
                                     component=component, actions=visible))
        if children:
            nodes.append(dict(id=group, parentId=None, name=title, sort=order, component=None, actions={}))
            nodes.extend(children)
    return nodes


def profiles(sid):
    def person(number, name, dept, codes, extra=(), enabled=True):
        return dict(id=f"{sid}-U{number:02}", name=name, enabled=enabled,
                    primaryDepartmentId=f"{sid}-{dept}",
                    otherDepartmentIds=[f"{sid}-{code}" for code in extra],
                    roleIds=[f"{sid}-R-{code}" for code in codes.split()])

    return [
        person(1, "小满", "RUN", "OPS"),
        person(2, "小澈", "PRD", "LEAD"),
        person(3, "小序", "FIELD", "VIEW"),
        person(4, "小禾", "DATA", "VIEW DATA", extra=("RUN",)),
        person(5, "小岚", "DATA", "VIEW"),
        person(6, "小望", "RUN", "LEGACY"),
        person(7, "小宁", "RUN", "ASSET", enabled=False),
        person(8, "小泉", "FIELD", "REVIEW"),
        person(9, "小杉", "HQ", "SYS"),
    ]
