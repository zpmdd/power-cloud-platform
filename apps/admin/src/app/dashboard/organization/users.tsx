import { useState } from "react";

import { FolderTree, UsersRound } from "lucide-react";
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
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { Branch, Filter, SearchBox, State } from "./filters";
import {
  ancestry,
  type Directory,
  type EditorProps,
  members,
  names,
  type Profile,
  same,
  scopes,
  toggle,
} from "./organization";

type UsersProps = EditorProps & { department: string; select: (id: string) => void };

export function Users({ data, department, select, save, refresh }: UsersProps) {
  const { role } = useStation();
  const [keyword, setKeyword] = useState("");
  const [state, setState] = useState("all");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [current, setCurrent] = useState<Profile>();
  const q = keyword.trim().toLowerCase();
  const rows = (department ? members(data, department) : data.users).filter(
    (item) =>
      (state === "all" || item.enabled === (state === "enabled")) &&
      [item.id, item.name, names(data.roles, item.roleIds)].join(" ").toLowerCase().includes(q),
  );
  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="panel overflow-hidden">
        <div className="flex items-center gap-2 border-b px-4 py-3.5">
          <FolderTree className="text-muted-foreground size-4" />
          <h2 className="panel-title">部门筛选</h2>
        </div>
        <div className="space-y-1 p-2">
          <Button
            variant={department ? "ghost" : "secondary"}
            onClick={() => select("")}
            aria-pressed={!department}
            className="w-full justify-start"
          >
            <UsersRound />
            全部成员<span className="ml-auto text-xs tabular-nums">{data.users.length}</span>
          </Button>
          {data.departments.map((item) => {
            const parents = ancestry(data.departments, item);
            if (parents.some((id) => collapsed.includes(id))) return null;
            const branch = data.departments.some((d) => d.parentId === item.id);
            return (
              <div key={item.id} style={{ paddingLeft: parents.length * 14 }} className="flex items-center">
                {branch ? (
                  <Branch
                    name={item.name}
                    open={!collapsed.includes(item.id)}
                    toggle={() => setCollapsed(toggle(collapsed, item.id))}
                  />
                ) : (
                  <span className="size-6" />
                )}
                <Button
                  variant={department === item.id ? "secondary" : "ghost"}
                  className="min-w-0 flex-1 justify-between px-2"
                  aria-pressed={department === item.id}
                  onClick={() => select(item.id)}
                >
                  {item.name}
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
            {department ? names(data.departments, [department]) : "用户档案"} · {rows.length} 人
          </h2>
          <div className="flex flex-wrap gap-2">
            <SearchBox value={keyword} change={setKeyword} label="搜索姓名、档案号或角色" />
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
                      aria-label={item.name + (role === "operator" ? "的状态与角色" : "的档案")}
                      onClick={() => setCurrent(item)}
                    >
                      {role === "operator" ? "状态与角色" : "查看档案"}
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
  const [enabled, setEnabled] = useState(user.enabled);
  const [roleIds, setRoleIds] = useState(user.roleIds);
  const editable = role === "operator";
  const locked = !editable || busy || Boolean(failure?.conflict);
  const dirty = enabled !== user.enabled || !same(roleIds, user.roleIds);
  const codes = new Set(data.roles.filter((r) => roleIds.includes(r.id)).flatMap((r) => r.permissions));
  function submit() {
    if (locked || !dirty) return;
    void execute(
      (signal) =>
        jsonRequest<Directory>(
          role,
          stationPath(station.id, `organization/users/${encodeURIComponent(user.id)}`),
          signal,
          {
            method: "PUT",
            body: { version: data.version, enabled, roleIds },
          },
        ),
      (next) => {
        save(next);
        close();
        toast.success(`${user.name} 的虚构档案已更新`, { description: "本站预览已重新计算，模拟请求身份保持不变。" });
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {user.name} · {editable ? "状态与角色" : "虚构档案"}
          </DialogTitle>
          <DialogDescription>
            {user.id} · {names(data.departments, [user.primaryDepartmentId])}
            {user.otherDepartmentIds.length > 0 && ` · 兼任${names(data.departments, user.otherDepartmentIds)}`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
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
          <p className="text-muted-foreground text-xs">
            停用时保留分配记录，站点预览将排除该人员。档案角色与当前模拟请求身份独立。
          </p>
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
            <Button onClick={submit} disabled={locked || !dirty}>
              {busy ? "正在保存…" : "保存档案"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
