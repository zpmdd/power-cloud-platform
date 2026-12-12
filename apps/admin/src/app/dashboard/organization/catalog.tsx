import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Branch, Filter, SearchBox, State } from "./filters";
import {
  actionNames,
  ancestry,
  type Directory,
  type EditorProps,
  type Menu,
  members,
  names,
  type ProfileRole,
  scopes,
  toggle,
} from "./organization";
import { RoleEditor } from "./role-editor";

type ListProps = { data: Directory; inspect: (id: string) => void };

export function Departments({ data, inspect }: ListProps) {
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [keyword, setKeyword] = useState("");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const kinds = [...new Set(data.departments.map((item) => item.kind))].map((name) => ({ id: name, name }));
  const q = keyword.trim().toLowerCase();
  const filtering = Boolean(q || code.trim() || kind !== "all" || status !== "all");
  const rows = data.departments.filter((item) => {
    if (!filtering) return !ancestry(data.departments, item).some((id) => collapsed.includes(id));
    return (
      item.name.toLowerCase().includes(q) &&
      item.code.toLowerCase().includes(code.trim().toLowerCase()) &&
      (kind === "all" || item.kind === kind) &&
      (status === "all" || item.enabled === (status === "enabled"))
    );
  });
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <h2 className="panel-title">部门层级</h2>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={keyword} change={setKeyword} label="搜索部门名称" />
          <Input
            aria-label="类别编码"
            placeholder="类别编码"
            className="h-8 w-32"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Filter label="全部部门类型" options={kinds} value={kind} change={setKind} />
          <Filter value={status} change={setStatus} />
          <Button
            size="sm"
            variant="ghost"
            disabled={!filtering}
            onClick={() => {
              setKeyword("");
              setKind("all");
              setCode("");
              setStatus("all");
            }}
          >
            重置
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>部门名称</th>
              <th>类别编码</th>
              <th>类型</th>
              <th>上级部门</th>
              <th>状态</th>
              <th className="text-right">成员（含下级）</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const branch = !filtering && data.departments.some((d) => d.parentId === item.id);
              return (
                <tr key={item.id}>
                  <td>
                    <div
                      className="flex items-center gap-1 font-medium"
                      style={{ paddingLeft: filtering ? 0 : ancestry(data.departments, item).length * 18 }}
                    >
                      {branch ? (
                        <Branch
                          name={item.name}
                          open={!collapsed.includes(item.id)}
                          toggle={() => setCollapsed(toggle(collapsed, item.id))}
                        />
                      ) : (
                        <span className="size-6" />
                      )}
                      {item.name}
                      {item.id === data.ownerDepartmentId && (
                        <span className="ml-1 text-xs text-(--series-primary)">本站管理部门</span>
                      )}
                    </div>
                  </td>
                  <td>{item.code}</td>
                  <td>{item.kind}</td>
                  <td>{item.parentId ? names(data.departments, [item.parentId]) : "—"}</td>
                  <td>
                    <State enabled={item.enabled} />
                  </td>
                  <td className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-(--series-primary)"
                      onClick={() => inspect(item.id)}
                      aria-label={`查看${item.name}成员`}
                    >
                      {members(data, item.id).length} 人 · 查看
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>没有匹配的部门</Empty>}
    </section>
  );
}

export function Roles({ data, inspect, save, refresh, readOnly }: ListProps & EditorProps) {
  const { role } = useStation();
  const [editing, setEditing] = useState<ProfileRole | undefined>(undefined);
  const [code, setCode] = useState("");
  const [keyword, setKeyword] = useState("");
  const [state, setState] = useState("all");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const q = keyword.trim().toLowerCase();
  const rows = data.roles.filter((item) => {
    const date = item.createdAt.slice(0, 10);
    return (
      (state === "all" || item.assignable === (state === "enabled")) &&
      (!start || start <= date) &&
      (!end || date <= end) &&
      [item.name, ...item.permissions, actionNames(data, item.permissions)].join(" ").toLowerCase().includes(q) &&
      item.code.toLowerCase().includes(code.trim().toLowerCase())
    );
  });
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <SearchBox value={keyword} change={setKeyword} label="搜索角色名称或动作" />
        <Input
          aria-label="权限字符"
          placeholder="权限字符"
          className="h-8 w-32"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Filter value={state} change={setState} />
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
          创建日期
          <Input
            type="date"
            className="h-8 w-36"
            aria-label="创建起始日期"
            max={end}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
          至
          <Input
            type="date"
            className="h-8 w-36"
            aria-label="创建结束日期"
            min={start}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={!start && !end && !code && !keyword && state === "all"}
          onClick={() => {
            setCode("");
            setStart("");
            setEnd("");
            setState("all");
            setKeyword("");
          }}
        >
          重置
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>角色名称</th>
              <th>权限字符</th>
              <th>数据范围</th>
              <th>分配状态</th>
              <th>创建时间</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => (
              <tr key={item.id}>
                <td className="font-medium">{item.name}</td>
                <td className="font-mono text-xs">{item.code}</td>
                <td>
                  {scopes[item.scope]}
                  {item.departmentIds.length > 0 && ` · ${names(data.departments, item.departmentIds)}`}
                </td>
                <td>
                  <State enabled={item.assignable} />
                </td>
                <td>{item.createdAt.slice(0, 16).replace("T", " ")}</td>
                <td className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-(--series-primary)"
                    aria-label={`查看${item.name}权限`}
                    onClick={() => inspect(item.id)}
                  >
                    查看权限（{item.permissions.length}）
                  </Button>
                  {role === "operator" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={readOnly}
                      aria-label={`修改${item.name}`}
                      onClick={() => setEditing(item)}
                    >
                      修改
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>{start && end && start > end ? "结束日期不能早于起始日期" : "没有匹配的角色"}</Empty>}
      <p className="text-muted-foreground border-t px-4 py-3 text-xs">
        虚构岗位仅用于草案预览。停用角色停止新分配，已有分配保留至手动撤销。
      </p>
      {editing && (
        <RoleEditor data={data} item={editing} save={save} refresh={refresh} close={() => setEditing(undefined)} />
      )}
    </section>
  );
}

export function Menus({ data, selected, select }: { data: Directory; selected: string; select: (id: string) => void }) {
  const { role, station } = useStation();
  const [keyword, setKeyword] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const query =
    selected === "all" ? null : stationPath(station.id, `organization/menus?roleId=${encodeURIComponent(selected)}`);
  const [descending, setDescending] = useState(false);
  const filtered = useResource<Menu[]>(role, query);
  const menus = selected === "all" ? data.menus : filtered.data;
  const q = keyword.trim().toLowerCase();
  const groups = menus?.filter((m) => !m.parentId).map((m) => m.id) ?? [];
  const bySort = (a: Menu, b: Menu) => (descending ? b.sort - a.sort : a.sort - b.sort);
  const matches = (item: Menu) =>
    [item.name, item.id, item.component, ...Object.entries(item.actions).flat()].join(" ").toLowerCase().includes(q);
  const rows = menus
    ?.filter((item) => !item.parentId)
    .sort(bySort)
    .flatMap((group) => {
      const children = menus
        .filter((item) => item.parentId === group.id && (matches(group) || matches(item)))
        .sort(bySort);
      if (!children.length && !matches(group)) return [];
      return !q && collapsed.includes(group.id) ? [group] : [group, ...children];
    });
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <Filter
          label="全部角色"
          options={data.roles}
          quoteNames
          value={selected}
          change={(id) => {
            select(id);
            setCollapsed([]);
          }}
        />
        <SearchBox value={keyword} change={setKeyword} label="搜索菜单、组件或权限标识" />
        {groups.length > 0 && !q && (
          <Button size="sm" variant="outline" onClick={() => setCollapsed(collapsed.length ? [] : groups)}>
            {collapsed.length ? "全部展开" : "全部收起"}
          </Button>
        )}
      </div>
      {!rows && <Pending {...filtered} />}
      {rows && !rows.length && <Empty>没有匹配的菜单或动作</Empty>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>菜单层级</th>
                <th aria-sort={descending ? "descending" : "ascending"}>
                  <button type="button" aria-label="切换同级菜单排序" onClick={() => setDescending(!descending)}>
                    排序 {descending ? "↓" : "↑"}
                  </button>
                </th>
                <th>节点标识</th>
                <th>组件标识</th>
                <th>虚构岗位动作与权限标识</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td>
                    {!item.parentId && !q ? (
                      <div className="flex items-center gap-1 font-medium">
                        <Branch
                          name={item.name}
                          open={!collapsed.includes(item.id)}
                          toggle={() => setCollapsed(toggle(collapsed, item.id))}
                        />
                        {item.name}
                      </div>
                    ) : (
                      <span className={item.parentId ? "pl-8" : "font-medium"}>{item.name}</span>
                    )}
                  </td>
                  <td>{item.sort}</td>
                  <td className="font-mono text-xs">{item.id}</td>
                  <td className="text-muted-foreground font-mono text-xs">{item.component ?? "—"}</td>
                  <td>
                    <div className="flex min-w-60 flex-wrap gap-x-5 gap-y-1">
                      {Object.entries(item.actions).map(([code, label]) => (
                        <span key={code}>
                          {label} <code className="text-muted-foreground text-xs">{code}</code>
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted-foreground border-t px-4 py-3 text-xs">
        组件标识和动作来自虚构目录。菜单可见性与站点数据范围分别核算。
      </p>
    </section>
  );
}
