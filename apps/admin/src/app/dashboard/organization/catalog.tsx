import { useState } from "react";

import { Download, Plus } from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ArchiveRow, ArchiveSwitch, type OpenArchive } from "./catalog-archive";
import { archiveStatus, catalogRows, catalogView } from "./catalog-archive-model";
import { DepartmentEditor } from "./department-editor";
import { canEditDepartments, departmentMembers, departmentRows, namedId } from "./department-model";
import { DirectoryAction, DirectoryMore } from "./directory-actions";
import { departmentHierarchy, localDirectoryCsv, menuCreationTime, registrationTime } from "./directory-display";
import { DirectoryField, useDirectoryColumns, useDirectorySelection } from "./directory-tools";
import { Branch, Filter, SearchBox, State } from "./filters";
import { ListTools, useTableRows } from "./list-tools";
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
  toggle,
} from "./organization";
import { roleScope } from "./role-catalog";
import { RoleEditor } from "./role-editor";

type ListProps = { data: Directory; inspect: (id: string) => void; reloadList?: () => void; openArchive: OpenArchive };

type DepartmentsProps = ListProps &
  EditorProps & {
    editing?: Department | "new";
    edit: (item?: Department | "new") => void;
  };

function DepartmentHierarchy({
  departments,
  item,
  data,
}: {
  departments: Department[];
  item: Department;
  data: Directory;
}) {
  const { path, incomplete, children } = departmentHierarchy(departments, item);
  return (
    <>
      <p className="text-muted-foreground text-xs">当前部门路径（含本部门）</p>
      {incomplete && <p>上级部门缺失，仅显示可见层级。</p>}
      <p>{path}</p>
      <p className="text-muted-foreground text-xs">直属下级（{children.length}）</p>
      {children.length ? (
        <ul className="space-y-1">
          {children.map((child) => (
            <li key={child.id}>
              {child.name}
              {archiveStatus(data, { group: "departments", id: child.id })?.archived && " · 已留档"}
            </li>
          ))}
        </ul>
      ) : (
        <p>暂无直属下级</p>
      )}
    </>
  );
}

export function Departments({
  data,
  inspect,
  save,
  refresh,
  readOnly,
  editing,
  edit,
  reloadList,
  openArchive,
}: DepartmentsProps) {
  const { station, role } = useStation();
  const view = useBusinessView();
  const supported = data.departmentEditing === true;
  const [showArchived, setArchived] = useState(false);
  const departments = departmentRows(data.departments);
  const { archived, rows: visible } = catalogView(data, "departments", showArchived, departments);
  const maintenance = !archived && supported && role === "operator";
  const editable = canEditDepartments(data, station.id, role, readOnly);
  const [savedId, setSavedId] = useState("");
  const [parentId, setParentId] = useState("");
  function create(parent = "") {
    setParentId(parent);
    edit("new");
  }
  const branches = new Set(visible.flatMap((d) => (d.parentId ? [d.parentId] : [])));
  const [collapsed, setCollapsed] = useState<string[]>(() => (view === "departments" ? [...branches] : []));
  const [keyword, setKeyword] = useState("");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState("all");
  const [status, setStatus] = useState("all");
  const { picker, shown } = useDirectoryColumns("部门", [
    "部门名称",
    "部门类型",
    "类别编码",
    "排序",
    "状态",
    "创建时间",
    "上级部门",
    "成员（含下级）",
  ]);
  const kinds = [...new Set(data.departments.map((item) => item.kind))].map((name) => ({ id: name, name }));
  const q = keyword.trim().toLowerCase();
  const filtering = Boolean(q || code.trim() || kind !== "all" || status !== "all");
  const saved = visible.find((d) => d.id === savedId);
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
  const rows = visible.filter((item) => {
    if (!filtering && !archived) {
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
    <section className="panel @container overflow-hidden">
      <ListTools
        label="部门列表"
        columns={picker}
        summary={`${archived ? "留档部门" : "部门层级"} · ${rows.length} 项`}
        refresh={reloadList}
        filtering={filtering}
        reset={reset}
        actions={
          <>
            {data.catalogArchive && <ArchiveSwitch archived={archived} change={setArchived} />}
            {maintenance && (
              <Button size="sm" disabled={!editable} onClick={() => create()}>
                <Plus /> 新增部门
              </Button>
            )}
            {!archived && (
              <>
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
              </>
            )}
          </>
        }
      >
        <div data-directory-fields="">
          <DirectoryField label="部门名称">
            <SearchBox value={keyword} change={setKeyword} label="搜索部门名称" />
          </DirectoryField>
          <DirectoryField label="类别编码">
            <Input
              aria-label="类别编码"
              placeholder="类别编码"
              className="h-8 w-32"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </DirectoryField>
          <DirectoryField label="部门类型">
            <Filter label="全部部门类型" options={kinds} value={kind} change={setKind} />
          </DirectoryField>
          <DirectoryField label="部门状态">
            <Filter label="全部部门状态" value={status} change={setStatus} />
          </DirectoryField>
        </div>
      </ListTools>
      <div className="text-muted-foreground space-y-1 px-4 pb-3 text-xs leading-5">
        {!supported && <p>当前服务仅支持查阅部门与成员。请升级服务后再维护虚构部门。</p>}
        {supported && role !== "operator" && <p>当前角色只读，可展开部门或查看成员。</p>}
        {maintenance && readOnly && (
          <p>授权草案尚未处理完毕。请先在电站授权中保存、撤销修改或核对保存结果，再维护部门。</p>
        )}
        {archived && <p>留档部门按原树顺序列出，保留原号和停用状态。下方路径取自当前完整目录。</p>}
        {filtering && !archived && <p>筛选时显示所有匹配部门，重置后恢复原展开状态。</p>}
        <p>同级按排序值从小到大排列，未设置的排在最后。没有首次登记记录的部门，创建时间留空。</p>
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
        <table aria-label="部门目录" className="data-table">
          <thead>
            <tr>
              <th>部门名称</th>
              {shown("部门类型") && <th>部门类型</th>}
              {shown("类别编码") && <th>类别编码</th>}
              {shown("排序") && (
                <th className="text-right" title="同级排序">
                  排序
                </th>
              )}
              {shown("状态") && <th>状态</th>}
              {shown("创建时间") && <th>创建时间</th>}
              {shown("上级部门") && <th>上级部门</th>}
              {shown("成员（含下级）") && (
                <th className="text-right">
                  成员<span className="block">（含下级）</span>
                </th>
              )}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const branch = !archived && !filtering && branches.has(item.id);
              const label = choiceName(data.departments, item);
              const createdAt = registrationTime(data.departmentCreatedAt?.[item.id]);
              return (
                <tr key={item.id} className={item.id === savedId ? "bg-muted/50" : undefined}>
                  <td>
                    <div
                      className="flex items-center gap-1 font-medium"
                      style={{ paddingLeft: `min(${(depths.get(item.id) ?? 0) * 18}px, 6rem)` }}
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
                      <span className="max-w-60 min-w-[5em] wrap-anywhere whitespace-pre-wrap">
                        {item.name}
                        {item.id === data.ownerDepartmentId && (
                          <span className="block text-xs text-(--series-primary)">本站管理部门</span>
                        )}
                        <span className="text-muted-foreground block text-xs font-normal">{item.id}</span>
                        {archived && (
                          <span className="text-muted-foreground block text-xs font-normal">
                            上级路径 ·{" "}
                            {ancestry(departments, item)
                              .map((id) => names(departments, [id]))
                              .join(" / ")}
                          </span>
                        )}
                      </span>
                    </div>
                  </td>
                  {shown("部门类型") && <td>{item.kind}</td>}
                  {shown("类别编码") && <td>{item.code}</td>}
                  {shown("排序") && <td className="text-right">{item.sort}</td>}
                  {shown("状态") && (
                    <td>
                      <State enabled={item.enabled} />
                    </td>
                  )}
                  {shown("创建时间") && <td>{createdAt}</td>}
                  {shown("上级部门") && (
                    <td className="max-w-64 min-w-[5em] wrap-anywhere whitespace-pre-wrap">
                      {item.parentId ? namedId(data.departments, item.parentId) : "—"}
                    </td>
                  )}
                  {shown("成员（含下级）") && (
                    <td className="text-right">
                      {archived ? (
                        `${membership.get(item.id)?.size} 人`
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-(--series-primary)"
                          onClick={() => inspect(item.id)}
                          aria-label={`查看${label}成员`}
                        >
                          {membership.get(item.id)?.size} 人 · 查看
                        </Button>
                      )}
                    </td>
                  )}
                  <td className="text-right">
                    <div data-row-actions="">
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button type="button" variant="ghost" size="sm" aria-label={`查看部门详情 · ${label}`}>
                            详情
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent
                          align="end"
                          collisionPadding={8}
                          aria-label={`查看部门详情 · ${label}`}
                          className="max-h-[65dvh] w-[min(22rem,88vw)] overflow-y-auto p-4 text-sm wrap-anywhere"
                        >
                          <h3 className="font-medium">查看部门详情 · {label}</h3>
                          <p className="text-muted-foreground text-xs">本站虚构部门 · 只读</p>
                          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
                            <dt>部门名称</dt>
                            <dd>{item.name}</dd>
                            <dt>部门编号</dt>
                            <dd>{item.id}</dd>
                            <dt>部门类型</dt>
                            <dd>{item.kind}</dd>
                            <dt>类别编码</dt>
                            <dd>{item.code}</dd>
                            <dt>同级排序</dt>
                            <dd>{item.sort}</dd>
                            <dt>创建时间</dt>
                            <dd>{createdAt}</dd>
                            <dt>上级部门</dt>
                            <dd>{item.parentId ? namedId(data.departments, item.parentId) : "根部门"}</dd>
                            <dt>状态</dt>
                            <dd>
                              <State enabled={item.enabled} />
                            </dd>
                            <dt>含下级成员</dt>
                            <dd>{membership.get(item.id)?.size} 人</dd>
                          </dl>
                        </PopoverContent>
                      </Popover>
                      {maintenance &&
                        (item.parentId ? (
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
                        ))}
                      <DirectoryMore
                        label={label}
                        details={[
                          {
                            name: "部门层级",
                            label: `查看部门层级 · ${label.trim() || item.id}`,
                            content: <DepartmentHierarchy departments={departments} data={data} item={item} />,
                          },
                        ]}
                      >
                        {maintenance && item.enabled && (
                          <DirectoryAction
                            name="新增下级"
                            label={`在${label}下新增部门`}
                            disabled={!editable}
                            select={() => create(item.id)}
                          />
                        )}
                        {data.catalogArchive && (
                          <ArchiveRow
                            data={data}
                            target={{ group: "departments", id: item.id }}
                            readOnly={!editable || !reloadList}
                            open={openArchive}
                          />
                        )}
                      </DirectoryMore>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>{archived ? "没有匹配的留档部门" : "没有匹配的部门"}</Empty>}
      {editing && (
        <DepartmentEditor
          data={data}
          item={editing === "new" ? undefined : editing}
          parentId={editing === "new" ? parentId : undefined}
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

const allowAssignment = { id: "enabled", name: "允许新分配" };
const stopAssignment = { id: "disabled", name: "停止新分配" };

function assignmentLabel(item: ProfileRole) {
  return (item.assignable ? allowAssignment : stopAssignment).name;
}

export function Roles({ data, inspect, save, refresh, readOnly, reloadList, openArchive }: ListProps & EditorProps) {
  const { role, station } = useStation();
  const [editing, setEditing] = useState<{ item?: ProfileRole; focusAssignment?: boolean }>();
  const [createdId, setCreatedId] = useState("");
  const [showArchived, setArchived] = useState(false);
  const { archived, rows: available } = catalogView(data, "roles", showArchived);
  const created = !archived && available.find((item) => item.id === createdId);
  const canCreate =
    role === "operator" && data.stationId === station.id && data.fictional === true && data.roleCreation === true;
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [keyword, setKeyword] = useState("");
  const [state, setState] = useState("all");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const q = keyword.trim().toLowerCase();
  const exact = q && data.roles.find((item) => item.id.toLowerCase() === q);
  const rows = available.filter((item) => {
    const date = item.createdAt.slice(0, 10);
    return (
      (state === "all" || item.assignable === (state === "enabled")) &&
      (!start || start <= date) &&
      (!end || date <= end) &&
      item.name.toLowerCase().includes(name.trim().toLowerCase()) &&
      (exact
        ? item === exact
        : [item.name, ...item.permissions, actionNames(data, item.permissions)].join(" ").toLowerCase().includes(q)) &&
      item.code.toLowerCase().includes(code.trim().toLowerCase())
    );
  });
  const table = useTableRows(rows, {
    角色名称: (item) => item.name,
    权限字符: (item) => item.code,
    显示顺序: (item) => String(item.displayOrder ?? ""),
    创建时间: (item) => item.createdAt,
  });
  const { picker, shown } = useDirectoryColumns("角色", [
    "角色名称",
    "权限字符",
    "显示顺序",
    "分配状态",
    "创建时间",
    "数据范围",
  ]);
  const selection = useDirectorySelection(archived ? [] : table.visible, (item) => setEditing({ item }), !!readOnly);
  const sheet =
    !archived && data.fictional === true
      ? localDirectoryCsv(
          table.visible.filter((item) => !item.catalogOnly),
          shown("分配状态"),
        )
      : undefined;
  function reset() {
    setCode("");
    setStart("");
    setEnd("");
    setState("all");
    setKeyword("");
    setName("");
    table.first();
  }
  return (
    <section className="panel @container overflow-hidden">
      <ListTools
        label="角色列表"
        columns={picker}
        actions={
          <>
            {data.catalogArchive && (
              <ArchiveSwitch
                archived={archived}
                change={(value) => {
                  setArchived(value);
                  table.first();
                }}
              />
            )}
            {!archived && canCreate && (
              <Button size="sm" disabled={readOnly} onClick={() => setEditing({})}>
                <Plus /> 新增虚构目录角色
              </Button>
            )}
            {!archived && role === "operator" && selection.modify}
            {sheet &&
              (sheet.count ? (
                <Button asChild variant="outline" size="sm">
                  <a
                    href={`data:text/csv;charset=utf-8,${encodeURIComponent(sheet.csv)}`}
                    download="本地虚构角色清单.csv"
                  >
                    <Download /> 导出本页虚构清单（{sheet.count}）
                  </a>
                </Button>
              ) : (
                <Button disabled variant="outline" size="sm">
                  <Download /> 本页无可导出项
                </Button>
              ))}
          </>
        }
        summary={`${archived ? "留档角色" : "角色管理"} · ${rows.length} 个`}
        refresh={reloadList}
        filtering={Boolean(start || end || code || keyword || name || state !== "all")}
        onSearch={table.first}
        reset={reset}
      >
        <div data-directory-fields="">
          <DirectoryField label="角色名称">
            <SearchBox value={name} change={setName} label="角色名称" />
          </DirectoryField>
          <DirectoryField label="权限字符">
            <Input
              aria-label="权限字符"
              placeholder="权限字符"
              className="h-8 w-32"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </DirectoryField>
          <DirectoryField label="分配状态">
            <Filter label="全部分配状态" options={[allowAssignment, stopAssignment]} value={state} change={setState} />
          </DirectoryField>
          <DirectoryField label="创建起始">
            <Input
              type="date"
              className="h-8 w-36"
              aria-label="创建起始日期"
              max={end}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </DirectoryField>
          <DirectoryField label="创建结束">
            <Input
              type="date"
              className="h-8 w-36"
              aria-label="创建结束日期"
              min={start}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </DirectoryField>
          <DirectoryField label="关键词">
            <SearchBox value={keyword} change={setKeyword} label="搜索动作、标识或完整角色编号" />
          </DirectoryField>
        </div>
      </ListTools>
      {created && (
        <p role="status" className="flex flex-wrap items-center gap-2 px-4 pb-2 text-sm wrap-anywhere">
          新增目录记录 · {created.name}（{created.id}）
          {exact === created && table.visible.includes(created) ? (
            <Button variant="link" size="xs" onClick={reset}>
              显示全部角色
            </Button>
          ) : (
            <Button
              variant="link"
              size="xs"
              onClick={() => {
                reset();
                setKeyword(created.id);
              }}
            >
              清除其他筛选并定位
            </Button>
          )}
        </p>
      )}
      <p className="text-muted-foreground px-4 pb-3 text-xs leading-5">
        显示顺序取自档案，横线表示未记录。
        {sheet && `本地 CSV 仅含本页内置虚构名称${shown("分配状态") ? "和分配状态" : ""}，不按勾选范围导出。`}
        {sheet && sheet.count < table.visible.length && `已略过 ${table.visible.length - sheet.count} 条非内置名称。`}
      </p>
      <div className="overflow-x-auto">
        <table aria-label="虚构角色档案" className="data-table [&_input]:accent-primary [&_input]:size-4">
          <thead>
            <tr>
              {!archived && selection.header}
              {table.heading("角色名称")}
              {shown("权限字符") && table.heading("权限字符")}
              {shown("显示顺序") && table.heading("显示顺序")}
              {shown("分配状态") && <th>分配状态</th>}
              {shown("创建时间") && table.heading("创建时间")}
              {shown("数据范围") && <th>数据范围</th>}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {table.visible.map((item) => (
              <tr key={item.id} className="has-checked:bg-(--series-primary)/8">
                {!archived && selection.cell(item)}
                <td className="min-w-[5em] font-medium">
                  {item.name}
                  {item.catalogOnly && (
                    <span className="text-muted-foreground block text-xs">本站目录 · {item.id}</span>
                  )}
                </td>
                {shown("权限字符") && <td className="min-w-[6em] font-mono text-xs">{item.code}</td>}
                {shown("显示顺序") && <td className="text-right tabular-nums">{item.displayOrder ?? "—"}</td>}
                {shown("分配状态") && (
                  <td>
                    {!archived && role === "operator" && !readOnly ? (
                      <Button
                        size="sm"
                        variant="link"
                        className="px-0"
                        aria-label={`修改${item.name}的分配状态，当前${assignmentLabel(item)}`}
                        onClick={() => setEditing({ item, focusAssignment: true })}
                      >
                        {assignmentLabel(item)}
                      </Button>
                    ) : (
                      <span className={item.assignable ? "text-(--series-secondary)" : "text-muted-foreground"}>
                        {assignmentLabel(item)}
                      </span>
                    )}
                  </td>
                )}
                {shown("创建时间") && <td className="w-[7.5em]">{item.createdAt.slice(0, 19).replace("T", " ")}</td>}
                {shown("数据范围") && (
                  <td className="min-w-[5em]">
                    {roleScope(item)}
                    {item.departmentIds.length > 0 && ` · ${names(data.departments, item.departmentIds)}`}
                  </td>
                )}
                <td className="text-right">
                  <div data-row-actions="">
                    {!archived && role === "operator" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={readOnly}
                        aria-label={`修改${choiceName(data.roles, item)}`}
                        onClick={() => setEditing({ item })}
                      >
                        修改
                      </Button>
                    )}
                    {!archived && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        aria-label={`查看权限（${item.permissions.length}） · ${choiceName(data.roles, item)}`}
                        onClick={() => inspect(item.id)}
                      >
                        查看权限（{item.permissions.length}）
                      </Button>
                    )}
                    <RoleDetails
                      item={item}
                      data={data}
                      readOnly={!!readOnly || !reloadList || role !== "operator" || data.stationId !== station.id}
                      openArchive={openArchive}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <Empty>
          {start && end && start > end ? "结束日期不能早于起始日期" : `没有匹配的${archived ? "留档" : ""}角色`}
        </Empty>
      )}
      {table.pager}
      <p className="text-muted-foreground border-t px-4 py-3 text-xs">
        虚构岗位仅用于草案预览。停止新分配后，已有分配保留至手动撤销。
      </p>
      {editing && (
        <RoleEditor
          {...editing}
          data={data}
          readOnly={readOnly}
          save={save}
          created={setCreatedId}
          refresh={refresh}
          close={() => setEditing(undefined)}
        />
      )}
    </section>
  );
}

function RoleDetails({
  data,
  item,
  readOnly,
  openArchive,
}: {
  data: Directory;
  item: ProfileRole;
  readOnly: boolean;
  openArchive: OpenArchive;
}) {
  const label = choiceName(data.roles, item);
  const people = data.users.filter((entry) => entry.roleIds.includes(item.id));
  return (
    <DirectoryMore
      label={label}
      details={[
        {
          name: "数据范围",
          label: `查看数据范围 · ${label}`,
          content: (
            <>
              <p>档案数据范围 · {roleScope(item)}</p>
              {item.departmentIds.length > 0 && <p>指定部门 · {names(data.departments, item.departmentIds)}</p>}
              <p className="text-muted-foreground text-xs">仅展示虚构角色的范围设置，实际登录权限不变。</p>
            </>
          ),
        },
        {
          name: "已分配用户",
          label: `查看已分配用户 · ${label}`,
          content: (
            <>
              <p className="text-muted-foreground text-xs">本站虚构档案 · 只读 · 共 {people.length} 人</p>
              {!people.length && <p>暂无分配此角色的用户档案</p>}
              <ul className="space-y-1">
                {people.map((person) => (
                  <li key={person.id}>
                    {person.name} · {person.id}
                    {!person.enabled && " · 已停用"}
                  </li>
                ))}
              </ul>
            </>
          ),
        },
      ]}
    >
      {data.catalogArchive && (
        <ArchiveRow data={data} target={{ group: "roles", id: item.id }} readOnly={readOnly} open={openArchive} />
      )}
    </DirectoryMore>
  );
}

export type MenuProps = { data: Directory; selected: string; select: (id: string) => void; reloadList?: () => void };

export function Menus({
  data,
  selected,
  select,
  nodes,
  change,
  reloadList,
}: MenuProps & {
  nodes?: LayoutNode[];
  change?: (next: LayoutNode[]) => void;
}) {
  const { role, station } = useStation();
  const [keyword, setKeyword] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [moving, setMoving] = useState<LayoutNode>();
  const { picker, shown } = useDirectoryColumns("菜单", ["菜单名称", "创建时间"]);
  const [status, setStatus] = useState("all");
  const options = catalogRows(data, "roles");
  const profile = options.find((r) => r.id === selected);
  const query =
    nodes || !profile ? null : stationPath(station.id, `organization/menus?roleId=${encodeURIComponent(selected)}`);
  const [descending, setDescending] = useState(false);
  const filtered = useResource<Menu[]>(role, query);
  const legacy = selected === "all" ? data.menus : filtered.data;
  const menus = nodes ? menuCatalog(nodes, profile) : legacy;
  const byId = new Map(nodes?.map((node) => [node.id, node]));
  const scope = nodes ? status : "all";
  const filtering = Boolean(keyword.trim()) || scope !== "all";
  const groups = menus?.filter((m) => !m.parentId).map((m) => m.id) ?? [];
  const rows = menus && menuRows(menus, byId, { keyword, status: scope, collapsed, descending });
  if (selected !== "all" && !profile) {
    return (
      <p role="status" className="text-sm">
        所选岗位已不在现行目录，未扩大查询范围。
        <Button variant="link" onClick={() => select("all")}>
          查看全部现行角色
        </Button>
      </p>
    );
  }
  return (
    <section className="panel @container overflow-hidden">
      <ListTools
        label="菜单列表"
        columns={picker}
        summary={`菜单目录 · ${rows?.length ?? 0} 项`}
        filtering={filtering || selected !== "all"}
        reset={() => {
          setKeyword("");
          setStatus("all");
          select("all");
        }}
        refresh={query ? filtered.reload : reloadList}
        actions={
          groups.length > 0 &&
          !filtering && (
            <Button size="sm" variant="outline" onClick={() => setCollapsed(collapsed.length ? [] : groups)}>
              {collapsed.length ? "全部展开" : "全部收起"}
            </Button>
          )
        }
      >
        <div data-directory-fields="">
          <DirectoryField label="关键词">
            <SearchBox value={keyword} change={setKeyword} label="搜索菜单、组件或权限标识" />
          </DirectoryField>
          {nodes && (
            <DirectoryField label="菜单状态">
              <Filter label="全部菜单状态" value={status} change={setStatus} />
            </DirectoryField>
          )}
          <DirectoryField label="目录角色">
            <Filter
              label="全部角色"
              options={options}
              quoteNames
              value={selected}
              change={(id) => {
                select(id);
                setCollapsed([]);
              }}
            />
          </DirectoryField>
        </div>
      </ListTools>
      <p className="text-muted-foreground px-4 pb-3 text-xs leading-5">
        创建时间只取当前节点的建档记录，没有单项记录时显示横线。
        {nodes && (
          <>
            目录保留{profile ? "所选岗位的" : "全部"}动作，含已停用入口。点击排序只改变列表显示。
            {scope !== "all" && "按节点自身状态筛选，保留匹配项的上级路径。"}
            {change && "启停和位置调整作用于本站完整方案，预览确认后才保存。"}
            {profile && !profile.assignable && "该岗位已停止新分配。"}
          </>
        )}
      </p>
      {!rows && <Pending {...filtered} />}
      {rows && !rows.length && <Empty>没有匹配的菜单或动作</Empty>}
      {rows && rows.length > 0 && (
        <div className="max-h-[60dvh] overflow-auto">
          <table aria-label="菜单目录与设置" className="data-table">
            <thead className="bg-background sticky top-0 z-10">
              <tr>
                <th>菜单名称</th>
                <th className="text-right" aria-sort={descending ? "descending" : "ascending"}>
                  <button type="button" aria-label="切换同级菜单排序" onClick={() => setDescending(!descending)}>
                    排序 {descending ? "↓" : "↑"}
                  </button>
                </th>
                <th>节点标识</th>
                <th>组件标识</th>
                {nodes && <th>状态</th>}
                {shown("创建时间") && <th>创建时间</th>}
                <th>虚构岗位动作与权限标识</th>
                <th className="text-right">操作</th>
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
                    <td className="text-right">{item.sort}</td>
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
                    {shown("创建时间") && <td>{menuCreationTime(item)}</td>}
                    <td>
                      <div className="flex min-w-32 flex-wrap gap-x-3 gap-y-1">
                        {Object.entries(item.actions).map(([code, label]) => (
                          <span key={code} className="min-w-0">
                            {label} <code className="text-muted-foreground block text-xs">{code}</code>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="text-right">
                      {change && nodes && node && !pathOnly ? (
                        <div data-row-actions="">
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
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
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
