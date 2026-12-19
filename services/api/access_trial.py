"""独立本机账号与一站虚构档案的显式关联。默认不开放管理入口。"""
import json
from threading import Lock

from domain import check, now
from identity import MENU_PAGE_IDS
from modules import organization
from modules.organization.preview import lineage, memberships


class _LinkedVersion:
    # 每次登录独有。身份层按对象比较，只有核对通过才复用原对象。
    def __init__(self, binding, profile, sources, organization):
        self.binding = binding
        self.profile = profile
        self.sources = sources
        self.organization = self.checked = organization
        self.lock = Lock()


def initialize(db):
    db.execute("""
        CREATE TABLE IF NOT EXISTS trial_account_bindings(
            actor TEXT NOT NULL, version INTEGER NOT NULL,
            profile TEXT, departments TEXT NOT NULL, organization_version INTEGER NOT NULL,
            changed_by TEXT NOT NULL, changed_at TEXT NOT NULL,
            PRIMARY KEY(actor,version))
    """)


def _binding(row):
    if row is None:
        return dict(version=0, profileId=None, departmentIds=[])
    return dict(version=row["version"], profileId=row["profile"], departmentIds=json.loads(row["departments"]))


def binding(db, actor):
    return _binding(db.execute("SELECT * FROM trial_account_bindings WHERE actor=? ORDER BY version DESC LIMIT 1",
                               (actor,)).fetchone())


def _scope(data, rule, stations):
    uid = rule["profileId"]
    if uid is None:
        return list(stations), None, []
    user = next((u for u in data["users"] if u["id"] == uid), None)
    if not user or not user["enabled"]:
        return [], False, []
    paths = lineage(data["departments"])
    sources = sorted({parent for dept in memberships(user) for parent in paths.get(dept, ())
                      if parent in rule["departmentIds"]})
    return [sid for sid in stations if sid != "S1" or sources], True, sources


def access(db, actor, stations, previous=None):
    # 在第一次读库前取进度。并行请求可以各自核对自己的快照，读库期间不持锁。
    since = None
    if isinstance(previous, _LinkedVersion):
        with previous.lock:
            since = previous.checked
    # 独立账号的岗位、站点先由身份库确认。已绑定的规则在关闭管理入口后仍参与检查。
    rule = binding(db, actor)
    uid = rule["profileId"]
    if uid is None:
        return tuple(stations), rule["version"]
    data = organization.read_for_access(db)
    selected, enabled, sources = _scope(data, rule, stations)
    check(enabled, 401, "关联档案已停用，请联系演练管理人")
    revision = db.execute("SELECT MAX(version) FROM organization_history WHERE station='S1' AND subject=?",
                          (uid,)).fetchone()[0]
    current = data["version"]
    if (since is not None and since <= current and previous.binding == rule["version"]
            and previous.profile == revision and previous.sources == tuple(sources)):
        if since == current:
            return tuple(selected), previous
        # 当前命中相同也可能中途调出又调回。只有整段核完才推进，晚完成的旧读不能回退进度。
        for tree in organization.departments.prior_trees(db, "S1", data["departments"], since):
            _, _, earlier = _scope(dict(data, departments=tree), rule, stations)
            if earlier != sources:
                break
        else:
            with previous.lock:
                previous.checked = max(previous.checked, current)
            return tuple(selected), previous
    return tuple(selected), _LinkedVersion(rule["version"], revision, tuple(sources), current)


def _entry(db, data, account):
    rule = binding(db, account["actorId"])
    sites, enabled, sources = _scope(data, rule, account["stations"])
    return dict(account, binding=rule, profileEnabled=enabled, sourceIds=sources,
                effectiveStations=sites if account["enabled"] else [])


def _apply(db, data, actor, account, body):
    target = account["actorId"]
    check(body.keys() == {"version", "accountVersion", "organizationVersion", "profileId", "departmentIds"}
          and all(type(body[k]) is int for k in ("version", "accountVersion", "organizationVersion")),
          400, "请核对身份、组织与关联版本")
    previous = binding(db, target)
    check(body["version"] == previous["version"] and body["accountVersion"] == account["version"]
          and body["organizationVersion"] == data["version"], 409, "账号、组织或关联已更新，请刷新后再操作")
    uid, allowed = body["profileId"], body["departmentIds"]
    check(isinstance(allowed, list) and all(isinstance(k, str) for k in allowed)
          and len(allowed) == len(set(allowed)), 400, "请选取不重复的部门")
    if uid is None:
        check(not allowed, 400, "解除关联时须同时清空部门")
    else:
        check(isinstance(uid, str) and any(u["id"] == uid for u in data["users"]), 400, "请选择一站档案")
        check(set(allowed) <= {d["id"] for d in data["departments"] if d["enabled"]},
              400, "仅可选择一站已启用的部门")
        other = db.execute("""
            SELECT 1 FROM trial_account_bindings b WHERE b.profile=? AND b.actor<>?
                AND b.version=(SELECT MAX(version) FROM trial_account_bindings WHERE actor=b.actor)
        """, (uid, target)).fetchone()
        check(not other, 409, "该档案已关联其他虚构账号")
    check(previous["profileId"] != uid or previous["departmentIds"] != sorted(allowed), 400, "关联未发生变化")
    db.execute("INSERT INTO trial_account_bindings VALUES(?,?,?,?,?,?,?)",
               (target, body["version"] + 1, uid, json.dumps(sorted(allowed)), data["version"], actor, now()))


def handle(db, method, tail, body, account, admin):
    permitted = (admin and account and account["actorId"] == admin[0] and account["role"] == "operator"
                 and "S1" in account["stations"])
    if not permitted and method == "GET" and not tail:
        return dict(available=False)
    check(permitted, 403, "未启用虚构账号演练管理")
    actor, directory = admin
    data = organization.read_for_access(db)
    if method == "GET" and not tail:
        accounts = [_entry(db, data, row) for row in directory.list() if row["actorId"] != actor]
        return dict(available=True, stationId="S1", actorId=actor,
                    organizationVersion=data["version"], accounts=accounts, menuPageIds=list(MENU_PAGE_IDS))
    check(len(tail) == 2, 404, "演练路径不存在")
    group, target = tail
    check(target != actor, 403, "不能通过演练入口变更自身设置")
    if method == "GET" and group == "history":
        rows = db.execute("SELECT * FROM trial_account_bindings WHERE actor=? ORDER BY version DESC", (target,))
        return dict(actorId=target, accounts=directory.history(target),
                    bindings=[dict(_binding(r), organizationVersion=r["organization_version"],
                                   changedAt=r["changed_at"]) for r in rows])
    check(method == "PUT" and group in ("accounts", "bindings"), 405, "不支持该演练操作")
    if group == "accounts":
        check(body.keys() - {"hiddenPages"} == {"version", "enabled", "role", "stations"},
              400, "请提交完整账号设置")
        settings = dict(body)
        if "hiddenPages" in settings:
            settings["hidden_pages"] = settings.pop("hiddenPages")
        account = directory.update(target, **settings)
    else:
        account = directory.get(target)
        _apply(db, data, actor, account, body)
    return _entry(db, data, account)
