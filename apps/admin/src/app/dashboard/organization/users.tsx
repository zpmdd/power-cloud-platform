import { useState } from "react";

import { ChevronDown, FolderTree, UsersRound } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { Branch, Filter, SearchBox, State } from "./filters";
import {
  actionNames,
  ancestry,
  changes,
  type Directory,
  type EditorProps,
  type Impact,
  members,
  names,
  type Profile,
  same,
  scopes,
  toggle,
} from "./organization";
import { PreviewStatus, usePreview } from "./use-preview";

type UsersProps = EditorProps & { department: string; select: (id: string) => void };

export function Users({ data, department, select, save, refresh }: UsersProps) {
  const { role } = useStation();
  const [keyword, setKeyword] = useState("");
  const [state, setState] = useState("all");
  const [assignedRole, setAssignedRole] = useState("all");
  const [departmentQuery, setDepartmentQuery] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [current, setCurrent] = useState<Profile>();
  const term = departmentQuery.trim().toLowerCase();
  const tree = data.departments.map((item) => ({
    item,
    parents: ancestry(data.departments, item),
    match: Boolean(term) && item.name.toLowerCase().includes(term),
  }));
  const matches = tree.filter((node) => node.match);
  const ancestors = new Set(matches.flatMap((node) => node.parents));
  const visibleTree = term
    ? tree.filter(({ item, match }) => match || ancestors.has(item.id))
    : tree.filter(({ parents }) => !parents.some((id) => collapsed.includes(id)));
  const selected = tree.find(({ item }) => item.id === department);
  const path = selected
    ? [...selected.parents, department].map((id) => names(data.departments, [id])).join(" / ")
    : "用户档案";
  const q = keyword.trim().toLowerCase();
  const rows = (department ? members(data, department) : data.users).filter(
    (item) =>
      (assignedRole === "all" || item.roleIds.includes(assignedRole)) &&
      (state === "all" || item.enabled === (state === "enabled")) &&
      [item.id, item.name, names(data.roles, item.roleIds)].join(" ").toLowerCase().includes(q),
  );
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="panel @container overflow-hidden">
        <div className="flex items-center gap-2 px-4 pt-3.5">
          <FolderTree className="text-muted-foreground size-4" />
          <h2 className="panel-title">部门筛选</h2>
          {departmentQuery && (
            <Button
              variant="ghost"
              size="xs"
              className="ml-auto"
              aria-label="清空部门搜索"
              onClick={() => setDepartmentQuery("")}
            >
              清空
            </Button>
          )}
        </div>
        <div className="space-y-2 border-b p-3">
          <SearchBox value={departmentQuery} change={setDepartmentQuery} label="搜索部门名称" />
          {term && (
            <p role="status" className="text-muted-foreground text-xs leading-5">
              {matches.length ? `匹配 ${matches.length} 个部门，点选查看成员` : "未找到匹配的部门，请调整搜索词"}
            </p>
          )}
        </div>
        <div className="space-y-1 p-2">
          <Button
            variant={department ? "ghost" : "secondary"}
            onClick={() => {
              select("");
              setDepartmentQuery("");
            }}
            aria-pressed={!department}
            className="w-full justify-start"
          >
            <UsersRound />
            全部成员<span className="ml-auto text-xs tabular-nums">{data.users.length}</span>
          </Button>
          {visibleTree.map(({ item, parents, match }) => {
            const branch = !term && data.departments.some((d) => d.parentId === item.id);
            return (
              <div key={item.id} style={{ paddingLeft: parents.length * 14 }} className="flex items-center">
                {branch ? (
                  <Branch
                    name={item.name}
                    open={!collapsed.includes(item.id)}
                    toggle={() => setCollapsed(toggle(collapsed, item.id))}
                  />
                ) : (
                  <span className="grid size-6 shrink-0 place-items-center">
                    {ancestors.has(item.id) && <ChevronDown aria-hidden className="text-muted-foreground size-3" />}
                  </span>
                )}
                <Button
                  variant={department === item.id ? "secondary" : "ghost"}
                  className="min-w-0 flex-1 justify-between px-2"
                  aria-pressed={department === item.id}
                  onClick={() => select(item.id)}
                >
                  <span className={term && !match ? "text-muted-foreground" : undefined}>{item.name}</span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {item.enabled ? members(data, item.id).length : "停用"}
                  </span>
                </Button>
              </div>
            );
          })}
        </div>
        <p className="text-muted-foreground border-t px-4 py-3 text-xs">含下级与兼职，同一人员只计一次。</p>
      </aside>
      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <h2 className="panel-title">
            {path} · {rows.length} 人
          </h2>
          <div className="flex flex-wrap gap-2">
            <SearchBox value={keyword} change={setKeyword} label="搜索姓名、档案号或角色" />
            <Filter label="全部角色" value={assignedRole} change={setAssignedRole} options={data.roles} quoteNames />
            <Filter value={state} change={setState} />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>姓名 / 档案号</th>
                <th>归属部门</th>
                <th>档案角色</th>
                <th>状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="font-medium">{item.name}</div>
                    <div className="text-muted-foreground text-xs">{item.id}</div>
                  </td>
                  <td>
                    {names(data.departments, [item.primaryDepartmentId])}
                    {item.otherDepartmentIds.length > 0 && (
                      <p className="text-muted-foreground text-xs">
                        兼任 · {names(data.departments, item.otherDepartmentIds)}
                      </p>
                    )}
                  </td>
                  <td>
                    <div className="max-w-52 min-w-24 whitespace-normal">{names(data.roles, item.roleIds)}</div>
                  </td>
                  <td>
                    <State enabled={item.enabled} />
                  </td>
                  <td className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-(--series-primary)"
                      aria-label={item.name + (role === "operator" ? "的档案与角色" : "的档案")}
                      onClick={() => setCurrent(item)}
                    >
                      {role === "operator" ? "档案与角色" : "查看档案"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && (
          <Empty>
            暂无匹配的用户档案
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                select("");
                setDepartmentQuery("");
                setAssignedRole("all");
                setKeyword("");
                setState("all");
              }}
            >
              查看全部成员
            </Button>
          </Empty>
        )}
      </section>
      {current && (
        <ProfileDialog data={data} user={current} refresh={refresh} save={save} close={() => setCurrent(undefined)} />
      )}
    </div>
  );
}

function ProfileDialog({ data, user, save, refresh, close }: EditorProps & { user: Profile; close: () => void }) {
  const { station, role } = useStation();
  const { busy, execute, failure } = useOperation();
  const [name, setName] = useState(user.name);
  const [primaryDepartmentId, setPrimary] = useState(user.primaryDepartmentId);
  const [otherDepartmentIds, setOthers] = useState(user.otherDepartmentIds);
  const [enabled, setEnabled] = useState(user.enabled);
  const [roleIds, setRoleIds] = useState(user.roleIds);
  const editable = role === "operator";
  const locked = !editable || busy || Boolean(failure?.conflict);
  const dirty =
    enabled !== user.enabled ||
    !same(roleIds, user.roleIds) ||
    name.trim() !== user.name ||
    primaryDepartmentId !== user.primaryDepartmentId ||
    !same(otherDepartmentIds, user.otherDepartmentIds);
  const path = `organization/users/${encodeURIComponent(user.id)}`;
  const body = { version: data.version, name: name.trim(), primaryDepartmentId, otherDepartmentIds, enabled, roleIds };
  const trial = usePreview<Impact>(`${path}/preview`, dirty && name.trim() ? body : null);
  const proposed = trial.data;
  const current = data.preview.users.find((item) => item.userId === user.id)?.after;
  const effective = dirty ? proposed?.after : current;
  const canSave = !locked && dirty && Boolean(proposed);

  const codes = new Set(data.roles.filter((r) => roleIds.includes(r.id)).flatMap((r) => r.permissions));
  function submit() {
    if (!canSave) return;
    void execute(
      (signal) =>
        jsonRequest<Directory>(role, stationPath(station.id, path), signal, {
          method: "PUT",
          body,
        }),
      (next) => {
        save(next);
        close();
        toast.success(`${body.name} 的虚构档案已更新`, { description: "本站预览已重新计算，当前访问范围保持不变。" });
      },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {user.name} · {editable ? "档案与角色" : "虚构档案"}
          </DialogTitle>
          <DialogDescription>{user.id} · 仅填写虚构档案，变更不影响登录与实际操作权限。</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label htmlFor="org-profile-name" className="space-y-1.5">
              <span className="font-medium">用户名称</span>
              <Input
                id="org-profile-name"
                value={name}
                maxLength={24}
                required
                disabled={locked}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={!name.trim()}
              />
              {!name.trim() && <span className="text-destructive text-xs">请填写虚构名称</span>}
            </label>
            <div className="space-y-1.5">
              <span className="font-medium">主部门</span>
              <Select
                value={primaryDepartmentId}
                disabled={locked}
                onValueChange={(id) => {
                  setPrimary(id);
                  setOthers((existing) => existing.filter((other) => other !== id));
                }}
              >
                <SelectTrigger aria-label="主部门" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {data.departments.map((item) => (
                    <SelectItem key={item.id} value={item.id} disabled={!item.enabled}>
                      {item.name}
                      {!item.enabled && "（停用）"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-2" disabled={locked}>
            <legend className="mb-2 font-medium">兼职部门</legend>
            {data.departments
              .filter((item) => item.id !== primaryDepartmentId && item.enabled)
              .map((item) => (
                <label className="inline-flex items-center gap-1.5" key={item.id}>
                  <input
                    type="checkbox"
                    className="accent-primary size-4"
                    checked={otherDepartmentIds.includes(item.id)}
                    onChange={() => setOthers(toggle(otherDepartmentIds, item.id))}
                  />
                  {item.name}
                </label>
              ))}
          </fieldset>
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={enabled}
              disabled={locked}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            启用档案
          </label>
          <p className="text-muted-foreground text-xs">停用后保留角色分配，站点预览将排除该人员。</p>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 font-medium">分配角色（{roleIds.length}）</legend>
            {data.roles.map((item) => (
              <label
                key={item.id}
                className="has-checked:border-primary/40 has-checked:bg-muted/40 flex items-center gap-2 rounded-lg border p-2.5"
              >
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  checked={roleIds.includes(item.id)}
                  disabled={locked || (!item.assignable && !user.roleIds.includes(item.id))}
                  onChange={() => setRoleIds(toggle(roleIds, item.id))}
                />
                <span>
                  {item.name}
                  <span className="text-muted-foreground block text-xs">
                    {item.code} · {item.assignable ? scopes[item.scope] : "已停用，不再新分配"}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {user.roleIds.some(
            (id) => !roleIds.includes(id) && data.roles.some((item) => item.id === id && !item.assignable),
          ) && <p className="text-destructive text-xs">将撤销已停用的角色，保存后无法重新分配。</p>}
          <section className="rounded-lg border p-3 text-xs leading-5" aria-live="polite">
            <h3 className="text-sm font-medium">草案预计 · 按{data.draft ? "已存草案" : "样例基准"}计算</h3>
            <PreviewStatus {...trial} refresh={refresh} />
            {!name.trim() && <p>补全名称后自动试算。</p>}
            {proposed && (
              <p>
                {changes[proposed.change]} · {proposed.before.permissions.length} → {proposed.after.permissions.length}{" "}
                项动作
              </p>
            )}
            {proposed && proposed.addedPermissions.length > 0 && (
              <p>拟增加 · {actionNames(data, proposed.addedPermissions)}</p>
            )}
            {proposed && proposed.removedPermissions.length > 0 && (
              <p>拟减少 · {actionNames(data, proposed.removedPermissions)}</p>
            )}
            {effective && (
              <>
                <p>授权来源 · {names(data.departments, effective.sourceIds)}</p>
                <p>本站动作 · {effective.reason || actionNames(data, effective.permissions)}</p>
              </>
            )}
          </section>
          <details className="bg-muted/50 rounded-lg p-3">
            <summary className="cursor-pointer">所选角色的菜单与动作（{codes.size}）</summary>
            <p className="text-muted-foreground mt-2 text-xs">此处汇总岗位配置，本站范围见电站授权预览。</p>
            {data.menus.map((menu) => {
              const actions = Object.entries(menu.actions).filter(([code]) => codes.has(code));
              if (!actions.length) return null;
              return (
                <div key={menu.id} className="mt-2 text-xs">
                  <strong>{menu.name}</strong> · {actions.map(([, name]) => name).join("、")}
                </div>
              );
            })}
          </details>
          <Failure failure={failure} onRefresh={refresh} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            {editable ? "取消" : "关闭"}
          </Button>
          {editable && (
            <Button onClick={submit} disabled={!canSave}>
              {busy ? "正在保存…" : "保存档案"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
