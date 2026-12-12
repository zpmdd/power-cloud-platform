"""只比较本站虚构档案的样例基准和拟定方案，不参与请求鉴权。"""


def lineage(departments):
    # 目录按父先子后给出。停用节点与其子树不产生授权。
    paths = {None: []}
    for item in departments:
        prefix = paths[item["parentId"]]
        paths[item["id"]] = prefix + [item["id"]] if item["enabled"] and prefix is not None else None
    del paths[None]
    return {key: value or [] for key, value in paths.items()}


def memberships(person):
    return [person["primaryDepartmentId"], *person["otherDepartmentIds"]]


def covers(role, departments, owner, paths):
    scope = role["scope"]
    if scope == "ALL":
        return True
    if scope == "SELF":
        return owner in departments
    if scope == "SUBTREE":
        return any(dept in paths[owner] for dept in departments)
    return scope == "CUSTOM" and owner in role["departmentIds"]


def evaluate(data, plan, paths):
    # 来源取各有效部门的并集。角色限站名单只能缩小范围，个人提议不参与计算。
    sources = {key: [dept for dept in path if dept in plan["departmentIds"]]
               for key, path in paths.items()}
    results = {}
    for person in data["users"]:
        depts = [dept for dept in memberships(person) if paths[dept]]
        grants = sorted({source for dept in depts for source in sources[dept]})
        eligible = [role for role in data["roles"]
                    if role["id"] in person["roleIds"] and "station.read" in role["permissions"]
                    and covers(role, depts, data["ownerDepartmentId"], paths)]
        matched = [role for role in eligible if role["id"] in plan["roleIds"]]
        if not person["enabled"]:
            reason = "档案已停用"
        elif not grants:
            reason = "无部门授权"
        elif not person["roleIds"]:
            reason = "未分配角色"
        elif not eligible:
            reason = "角色无本站权限或范围不符"
        elif not matched:
            reason = "角色未列入本站"
        else:
            reason = ""
        if reason:
            matched = []
        # 仅将同一角色同时满足授权与范围的动作纳入预览，避免从其他角色拼接。
        permissions = sorted({op for role in matched for op in role["permissions"]})
        results[person["id"]] = dict(sourceIds=grants, roleIds=[r["id"] for r in matched],
                                      permissions=permissions, reason=reason)
    return sources, results


def impact(uid, before, after, plan):
    old, new = set(before["permissions"]), set(after["permissions"])
    if not old and new:
        change = "added"
    elif old and not new:
        change = "removed"
    elif old != new:
        change = "changed"
    else:
        change = "unchanged"
    return dict(userId=uid, before=before, after=after, change=change,
                addedPermissions=sorted(new - old), removedPermissions=sorted(old - new),
                pending=uid in plan["userIds"])


def profile_preview(data, original, updated):
    # 比较同一份已存方案下的档案变更。与草案相对基准的比较分开。
    plan = data["draft"] or data["baseline"]
    paths = lineage(data["departments"])
    uid = updated["id"]
    if original is None:
        before = dict(sourceIds=[], roleIds=[], permissions=[], reason="未建档")
    else:
        before = evaluate(dict(data, users=[original]), plan, paths)[1][uid]
    after = evaluate(dict(data, users=[updated]), plan, paths)[1][uid]
    result = dict(stationId=data["stationId"], version=data["version"], applied=False,
                  **impact(uid, before, after, plan))
    if original is None:
        result["created"] = True
    return result


def preview(data, plan):
    paths = lineage(data["departments"])
    _, baseline = evaluate(data, data["baseline"], paths)
    sources, proposed = evaluate(data, plan, paths)
    users = [impact(uid, baseline[uid], after, plan) for uid, after in proposed.items()]
    counts = dict(added=0, removed=0, changed=0, unchanged=0)
    for user in users:
        counts[user["change"]] += 1
    return dict(stationId=data["stationId"], version=data["version"], applied=False,
                departmentSources=sources, users=users, counts=counts)
