import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { DepartmentEditor } from "./department-editor";
import { canEditDepartments, departmentMembers, namedId } from "./department-model";
import { Branch, Filter, SearchBox, State } from "./filters";
import { menuCatalog, menuRows } from "./menu-layout";
import type { LayoutNode } from "./menu-navigation";
import { MenuPosition } from "./menu-position";
import {
  actionNames,
  ancestry,
  choiceName,
  type Department,
  type Directory,
  type EditorProps,
  type Menu,
  names,
  type ProfileRole,
  scopes,
  toggle,
} from "./organization";
import { RoleEditor } from "./role-editor";

type ListProps = { data: Directory; inspect: (id: string) => void };

type DepartmentsProps = ListProps &
  EditorProps & {
    editing?: Department | "new";
    edit: (item?: Department | "new") => void;
  };

export function Departments({ data, inspect, save, refresh, readOnly, editing, edit }: DepartmentsProps) {
  const { station, role } = useStation();
  const supported = data.departmentEditing === true;
  const maintenance = supported && role === "operator";
  const editable = canEditDepartments(data, station.id, role, readOnly);
  const [savedId, setSavedId] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [keyword, setKeyword] = useState("");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const kinds = [...new Set(data.departments.map((item) => item.kind))].map((name) => ({ id: name, name }));
  const q = keyword.trim().toLowerCase();
  const filtering = Boolean(q || code.trim() || kind !== "all" || status !== "all");
  const branches = new Set(data.departments.flatMap((d) => (d.parentId ? [d.parentId] : [])));
  const saved = data.departments.find((d) => d.id === savedId);
  const membership = departmentMembers(data);
  const depths = new Map<string, number>();
  const hidden = new Set<string>();
  const folded = new Set(collapsed);
  function reset() {
    setKeyword("");
    setKind("all");
    setCode("");
    setStatus("all");
  }
  const rows = data.departments.filter((item) => {
    if (!filtering) {
      if (item.parentId && (hidden.has(item.parentId) || folded.has(item.parentId))) {
        hidden.add(item.id);
        return false;
      }
      depths.set(item.id, item.parentId ? (depths.get(item.parentId) ?? 0) + 1 : 0);
      return true;
    }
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
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="panel-title mr-1">部门层级</h2>
          <Button
            size="sm"
            variant="outline"
            disabled={filtering || !collapsed.length}
            onClick={() => setCollapsed([])}
          >
            全部展开
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtering || [...branches].every((id) => collapsed.includes(id))}
            onClick={() => setCollapsed([...branches])}
          >
            全部收起
          </Button>
          {maintenance && (
            <Button size="sm" disabled={!editable} onClick={() => edit("new")}>
              新增部门
            </Button>
          )}
        </div>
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
          <Button size="sm" variant="ghost" disabled={!filtering} onClick={reset}>
            重置
          </Button>
        </div>
      </div>
      <div className="text-muted-foreground space-y-1 px-4 pb-3 text-xs leading-5">
        {!supported && <p>当前服务仅支持查阅部门与成员。请升级服务后再维护虚构部门。</p>}
        {supported && role !== "operator" && <p>当前角色只读，可展开部门或查看成员。</p>}
        {maintenance && readOnly && (
          <p>授权草案尚未处理完毕。请先在电站授权中保存、撤销修改或核对保存结果，再维护部门。</p>
        )}
        {filtering && <p>筛选时显示所有匹配部门，重置后恢复原展开状态。</p>}
        {saved && filtering && !rows.includes(saved) && (
          <p role="status">
            已保存的 {namedId(data.departments, saved.id)} 不在当前筛选范围内。
            <Button variant="link" size="xs" onClick={reset}>
              重置并查看
            </Button>
          </p>
        )}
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
              {maintenance && <th className="text-right">操作</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const branch = !filtering && branches.has(item.id);
              const label = choiceName(data.departments, item);
              return (
                <tr key={item.id} className={item.id === savedId ? "bg-muted/50" : undefined}>
                  <td>
                    <div
                      className="flex items-center gap-1 font-medium"
                      style={{ paddingLeft: (depths.get(item.id) ?? 0) * 18 }}
                    >
                      {branch ? (
                        <Branch
                          name={label}
                          open={!collapsed.includes(item.id)}
                          toggle={() => setCollapsed(toggle(collapsed, item.id))}
                        />
                      ) : (
                        <span className="size-6" />
                      )}
                      <span className="max-w-60 min-w-24 wrap-anywhere whitespace-pre-wrap">
                        {item.name}
                        <span className="text-muted-foreground block text-xs font-normal">{item.id}</span>
                      </span>
                      {item.id === data.ownerDepartmentId && (
                        <span className="ml-1 text-xs text-(--series-primary)">本站管理部门</span>
                      )}
                    </div>
                  </td>
                  <td>{item.code}</td>
                  <td>{item.kind}</td>
                  <td className="max-w-64 min-w-32 wrap-anywhere whitespace-pre-wrap">
                    {item.parentId ? namedId(data.departments, item.parentId) : "—"}
                  </td>
                  <td>
                    <State enabled={item.enabled} />
                  </td>
                  <td className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-(--series-primary)"
                      onClick={() => inspect(item.id)}
                      aria-label={`查看${label}成员`}
                    >
                      {membership.get(item.id)?.size} 人 · 查看
                    </Button>
                  </td>
                  {maintenance && (
                    <td className="text-right">
                      {item.parentId ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!editable}
                          aria-label={`修改${label}`}
                          onClick={() => edit(item)}
                        >
                          修改
                        </Button>
                      ) : (
                        <span className="text-muted-foreground text-xs">根部门只读</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>没有匹配的部门</Empty>}
      {editing && (
        <DepartmentEditor
          data={data}
          item={editing === "new" ? undefined : editing}
          readOnly={readOnly}
          refresh={refresh}
          close={() => edit()}
          save={(next, id) => {
            const row = next.departments.find((d) => d.id === id);
            if (row) {
              const parents = ancestry(next.departments, row);
              setCollapsed((ids) => ids.filter((key) => !parents.includes(key)));
            }
            setSavedId(id);
            save(next);
            edit();
          }}
        />
      )}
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

export type MenuProps = { data: Directory; selected: string; select: (id: string) => void };

export function Menus({
  data,
  selected,
  select,
  nodes,
  change,
}: MenuProps & {
  nodes?: LayoutNode[];
  change?: (next: LayoutNode[]) => void;
}) {
  const { role, station } = useStation();
  const [keyword, setKeyword] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [moving, setMoving] = useState<LayoutNode>();
  const [status, setStatus] = useState("all");
  const query =
    nodes || selected === "all"
      ? null
      : stationPath(station.id, `organization/menus?roleId=${encodeURIComponent(selected)}`);
  const [descending, setDescending] = useState(false);
  const filtered = useResource<Menu[]>(role, query);
  const profile = data.roles.find((r) => r.id === selected);
  const legacy = selected === "all" ? data.menus : filtered.data;
  const menus = nodes ? menuCatalog(nodes, profile) : legacy;
  const byId = new Map(nodes?.map((node) => [node.id, node]));
  const scope = nodes ? status : "all";
  const filtering = Boolean(keyword.trim()) || scope !== "all";
  const groups = menus?.filter((m) => !m.parentId).map((m) => m.id) ?? [];
  const rows = menus && menuRows(menus, byId, { keyword, status: scope, collapsed, descending });
  if (selected !== "all" && !profile) {
    return <Pending error="岗位已不在本站目录中，请重新选择。" reload={() => select("all")} />;
  }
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
        {nodes && <Filter label="全部菜单状态" value={status} change={setStatus} />}
        {filtering && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setKeyword("");
              setStatus("all");
            }}
          >
            清除筛选
          </Button>
        )}
        {groups.length > 0 && !filtering && (
          <Button size="sm" variant="outline" onClick={() => setCollapsed(collapsed.length ? [] : groups)}>
            {collapsed.length ? "全部展开" : "全部收起"}
          </Button>
        )}
      </div>
      {nodes && (
        <p className="text-muted-foreground px-4 pb-3 text-xs leading-5">
          目录保留{profile ? "所选岗位的" : "全部"}动作，含已停用入口。点击排序只改变列表显示。
          {scope !== "all" && "按节点自身状态筛选，保留匹配项的上级路径。"}
          {change && "启停和位置调整作用于本站完整方案，预览确认后才保存。"}
          {profile && !profile.assignable && "该岗位已停止新分配。"}
        </p>
      )}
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
                {nodes && <th>状态</th>}
                <th>虚构岗位动作与权限标识</th>
                {change && <th className="text-right">操作</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ item, pathOnly }) => {
                const node = byId.get(item.id);
                return (
                  <tr key={item.id}>
                    <td>
                      {!item.parentId && !filtering ? (
                        <div className="flex items-center gap-1 font-medium">
                          <Branch
                            name={item.name}
                            open={!collapsed.includes(item.id)}
                            toggle={() => setCollapsed(toggle(collapsed, item.id))}
                          />
                          {item.name}
                        </div>
                      ) : (
                        <span className={item.parentId ? "pl-8" : "font-medium"}>
                          {item.name}
                          {pathOnly && <span className="text-muted-foreground ml-2 text-xs font-normal">上级路径</span>}
                        </span>
                      )}
                    </td>
                    <td>{item.sort}</td>
                    <td className="font-mono text-xs">{item.id}</td>
                    <td className="text-muted-foreground font-mono text-xs">{item.component ?? "—"}</td>
                    {node && (
                      <td>
                        <State enabled={node.enabled} />
                        {node.parentId && byId.get(node.parentId)?.enabled === false && (
                          <p className="text-muted-foreground text-xs">上级停用，预览隐藏</p>
                        )}
                      </td>
                    )}
                    <td>
                      <div className="flex min-w-60 flex-wrap gap-x-5 gap-y-1">
                        {Object.entries(item.actions).map(([code, label]) => (
                          <span key={code}>
                            {label} <code className="text-muted-foreground text-xs">{code}</code>
                          </span>
                        ))}
                      </div>
                    </td>
                    {change && nodes && node && pathOnly && <td />}
                    {change && nodes && node && !pathOnly && (
                      <td className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`调整${node.name}位置`}
                          onClick={() => setMoving(node)}
                        >
                          调整位置
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`${node.enabled ? "停用" : "启用"}${node.name}`}
                          onClick={() =>
                            change(nodes.map((row) => (row.id === node.id ? { ...row, enabled: !row.enabled } : row)))
                          }
                        >
                          {node.enabled ? "停用" : "启用"}
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted-foreground border-t px-4 py-3 text-xs">
        组件标识和动作来自虚构目录。菜单可见性与站点数据范围分别核算。
      </p>
      {moving && change && nodes && (
        <MenuPosition item={moving} nodes={nodes} change={change} close={() => setMoving(undefined)} />
      )}
    </section>
  );
}
