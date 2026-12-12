"""虚构站内组织与岗位目录。编号用于关联业务档案，不是登录身份。"""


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
    def role(code, name, scope, day, permissions, assignable=True, custom=()):
        return dict(id=f"{sid}-R-{code}", code=code, name=name, scope=scope,
                    departmentIds=[f"{sid}-{dept}" for dept in custom],
                    createdAt=f"2026-10-{day:02}T09:00:00+08:00",
                    assignable=assignable, permissions=permissions.split())

    return [
        role("OPS", "日报填报员", "SELF", 1,
             "station.read device.list device.read file.preview daily.read daily.edit monthly.read"),
        role("LEAD", "巡检主管", "SUBTREE", 2,
             "station.read device.list device.read inspection.assign inspection.read"),
        role("VIEW", "运行观察员", "ALL", 3,
             "station.read device.list device.read daily.read monthly.read inspection.read"),
        role("DATA", "报表导出员", "CUSTOM", 4,
             "station.read daily.read daily.export monthly.read monthly.export", custom=("RUN",)),
        role("REVIEW", "巡检审核员", "SELF", 5,
             "station.read device.list device.read inspection.read inspection.return inspection.archive"),
        role("ASSET", "资产管理员", "ALL", 6,
             "station.read device.list device.read file.preview file.download"),
        role("SYS", "组织维护员", "ALL", 7,
             "user.read user.write user.roles role.read menu.read dept.read grant.read grant.dept grant.role"),
        role("LEGACY", "原值守岗", "ALL", 8, "station.read daily.read", assignable=False),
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
    ]),
    ("energy", "电量管理", [
        ("daily", "生产日报", "daily",
         {"daily.read": "查看日报", "daily.edit": "修订日报", "daily.export": "导出日报"}),
        ("monthly", "生产月报", "reports", {"monthly.read": "查看月报", "monthly.export": "导出月报"}),
    ]),
    ("work", "巡检管理", [
        ("plans", "巡检方案", "plans", {"inspection.assign": "下达巡检"}),
        ("tasks", "巡检审核", "tasks",
         {"inspection.read": "查看巡检", "inspection.return": "退回", "inspection.archive": "归档"}),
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
