import { type ReactElement, useRef, useState } from "react";

import { ChevronDown, FolderTree, Info, UserPlus, UsersRound } from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { AccountTrial, useAccountTrial } from "./account-trial";
import { catalogRows } from "./catalog-archive-model";
import { DirectoryHint, DirectoryMore, directorySelectClass, focusDirectoryTitle } from "./directory-actions";
import { registrationTime } from "./directory-display";
import { DirectoryField, useDirectoryColumns, useDirectorySelection } from "./directory-tools";
import { Branch, Filter, SearchBox, State } from "./filters";
import { ListTools, RowInfo, useTableRows } from "./list-tools";
import {
  actionNames,
  changes,
  choiceName,
  type Directory,
  type EditorProps,
  members,
  names,
  type Profile,
  type ProfileRole,
  same,
  scopes,
  toggle,
} from "./organization";
import { departmentTree } from "./organization-view";
import { type ProfileProps, useProfileSave } from "./profile-save";
import { roleScope } from "./role-catalog";
import { PreviewStatus } from "./use-preview";

type UsersProps = EditorProps & { department: string; select: (id: string) => void; reloadList?: () => void };
type ProfileTarget = { user?: Profile; focus?: "status" | "roles"; trigger?: HTMLButtonElement };
type OverviewProps = { data: Pick<Directory, "roles" | "departments" | "menus">; user?: Profile };

function ProfileMenus({
  data,
  roleIds,
  mode = "overview",
}: {
  data: OverviewProps["data"];
  roleIds: string[];
  mode?: "overview" | "view" | "edit";
}) {
  const codes = new Set(data.roles.filter((r) => roleIds.includes(r.id)).flatMap((r) => r.permissions));
  const content = (
    <>
      {codes.size > 0 && mode !== "view" && <p className="text-muted-foreground mt-2">角色配置不代表本站授权。</p>}
      {!codes.size && <p className="mt-2">暂无菜单动作</p>}
      {data.menus.map((menu) => {
        const actions = Object.entries(menu.actions).filter(([code]) => codes.has(code));
        if (!actions.length) return null;
        return (
          <div key={menu.id} className="mt-2">
            <strong>{menu.name}</strong> · {actions.map(([, name]) => name).join("、")}
          </div>
        );
      })}
    </>
  );
  if (mode === "overview") return content;
  return (
    <details className="bg-muted/50 rounded-lg p-3">
      <summary className="cursor-pointer">
        {mode === "view" ? "档案角色" : "所选角色"}的菜单与动作（{codes.size}）
      </summary>
      {content}
    </details>
  );
}

function ProfileRoleTable({ roles, title }: { roles: ProfileRole[]; title: string }) {
  return (
    <table
      className="w-full table-fixed text-left wrap-anywhere [&_:is(th,td)]:py-1.5 [&_:is(th,td)]:pr-2"
      aria-label={title}
    >
      <thead className="text-muted-foreground [&_th]:font-medium">
        <tr>
          <th scope="col">
            {title}（{roles.length}）
          </th>
          <th scope="col">权限字符</th>
          <th scope="col">数据范围</th>
        </tr>
      </thead>
      <tbody className="divide-y border-t">
        {roles.map((role) => (
          <tr key={role.id} className="align-top">
            <th scope="row" className="font-medium whitespace-pre-wrap">
              {role.name}
              {!role.assignable && <span className="text-muted-foreground inline-block">（停止新分配）</span>}
            </th>
            <td>{role.code}</td>
            <td>{roleScope(role)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ProfileReadout({ data, user }: { data: Directory; user: Profile }) {
  const departments = catalogRows(data, "departments");
  const roles = catalogRows(data, "roles");
  const assigned = roles.filter((role) => user.roleIds.includes(role.id));
  const unassigned = roles.filter((role) => !user.roleIds.includes(role.id));
  const remaining = departments.filter(
    (item) => item.id !== user.primaryDepartmentId && !user.otherDepartmentIds.includes(item.id),
  );
  const labels = new Map(
    departments.map((item) => [item.id, choiceName(data.departments, item) + (item.enabled ? "" : "（停用）")]),
  );
  const departmentName = (id: string) => labels.get(id) ?? "当前目录未列出";
  return (
    <>
      <dl className="[&_dt]:text-muted-foreground grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-2 [&_dd]:whitespace-pre-wrap">
        <dt>档案状态</dt>
        <dd>
          <State enabled={user.enabled} />
          {!user.enabled && " · 不计入站点预览"}
        </dd>
        <dt>主部门</dt>
        <dd>{departmentName(user.primaryDepartmentId)}</dd>
        <dt>兼职部门</dt>
        <dd>{user.otherDepartmentIds.map(departmentName).join("、") || "无"}</dd>
      </dl>
      <section className="space-y-2 border-t pt-2">
        {assigned.length > 0 && <ProfileRoleTable roles={assigned} title="档案角色" />}
        {!user.roleIds.length && <p>暂无档案角色</p>}
        {assigned.length < user.roleIds.length && (
          <p>当前目录未列出 {user.roleIds.length - assigned.length} 个已分配角色。</p>
        )}
        <p className="text-muted-foreground">档案角色仅供试算，不代表实际权限。</p>
        {assigned.length > 0 && <ProfileMenus data={data} roleIds={assigned.map((role) => role.id)} mode="view" />}
      </section>
      {(remaining.length > 0 || unassigned.length > 0) && (
        <details className="space-y-2 border-t pt-3">
          <summary className="cursor-pointer font-medium">
            未分配项（部门 {remaining.length} · 角色 {unassigned.length}）
          </summary>
          {remaining.length > 0 && (
            <p className="whitespace-pre-wrap">
              其他部门 · {remaining.map((item) => departmentName(item.id)).join("、")}
            </p>
          )}
          {unassigned.length > 0 && <ProfileRoleTable roles={unassigned} title="未分配角色" />}
        </details>
      )}
    </>
  );
}

const usage =
  "停用档案会保留历史、角色分配和原有关联。已有账号关联时，档案状态、主部门和兼职部门可能影响登录及可访问的站点。";

export function ProfileOverview({ data, user }: OverviewProps) {
  if (!user) return <p>请在本页勾选一条人员档案。</p>;
  return (
    <>
      <h3 className="font-medium">
        {user.name}（档案号 {user.id}）
      </h3>
      <p>
        档案状态 · <State enabled={user.enabled} />
      </p>
      <p>主部门 · {names(data.departments, [user.primaryDepartmentId])}</p>
      {!!user.otherDepartmentIds.length && <p>兼职部门 · {names(data.departments, user.otherDepartmentIds)}</p>}
      <p>档案角色 · {user.roleIds.length ? names(data.roles, user.roleIds) : "暂无档案角色"}</p>
      <ProfileMenus data={data} roleIds={user.roleIds} />
      <div className="text-muted-foreground space-y-1 border-t pt-2">
        <p>{usage}</p>
        <p>演练清单未列出，不代表档案可删除。</p>
      </div>
    </>
  );
}

function ProfileInfo({ children, ...props }: OverviewProps & { children: ReactElement }) {
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="档案与角色总览"
        className="max-h-[65dvh] w-[min(22rem,88vw)] overflow-y-auto p-4 text-sm wrap-anywhere"
      >
        <ProfileOverview {...props} />
      </PopoverContent>
    </Popover>
  );
}

export function ProfileActions({
  data,
  user,
  editable,
  open,
}: Required<OverviewProps> & { editable: boolean; open: (target: ProfileTarget) => void }) {
  return (
    <>
      <DirectoryHint text={editable ? "修改虚构人员档案" : "查看虚构人员档案"}>
        <Button
          size="sm"
          variant="ghost"
          className="text-(--series-primary)"
          aria-label={`${editable ? "修改档案与角色" : "查看档案"} · ${user.name}（${user.id}）`}
          aria-haspopup="dialog"
          onClick={(event) => open({ user, trigger: event.currentTarget })}
        >
          {editable ? "修改" : "查看档案"}
        </Button>
      </DirectoryHint>
      {editable && (
        <DirectoryHint text="分配角色（档案角色仅供试算）">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`为${user.name}（${user.id}）分配角色，仅供试算`}
            aria-haspopup="dialog"
            onClick={(event) => open({ user, focus: "roles", trigger: event.currentTarget })}
          >
            分配角色
          </Button>
        </DirectoryHint>
      )}
      <DirectoryMore
        label={`${user.name}（${user.id}）的档案说明与用户角色菜单总览`}
        hint="档案使用说明与用户角色菜单总览"
        details={[
          {
            name: "档案说明与角色总览",
            label: "档案说明与用户角色菜单总览",
            content: <ProfileOverview data={data} user={user} />,
          },
        ]}
      />
    </>
  );
}

export function Users({ data, department, select, save, refresh, readOnly, reloadList }: UsersProps) {
  const { role, station, actorId } = useStation();
  const directoryFirst = useBusinessView() === "users";
  const editable = role === "operator" && !readOnly;
  const [keyword, setKeyword] = useState("");
  const [name, setName] = useState("");
  const trial = useAccountTrial(data);
  const list = trial?.list;
  const [actorQuery, setActorQuery] = useState("");
  if (!list && actorQuery) setActorQuery("");
  const actorFilter = list ? actorQuery.trim() : "";
  const actors = new Map<string, string>();
  for (const entry of list?.accounts ?? []) {
    if (entry.binding.profileId) actors.set(entry.binding.profileId, entry.actorId);
  }
  const { shown, picker } = useDirectoryColumns(
    "用户",
    ["档案号", ...(list ? ["演练账号编号"] : []), "姓名", "部门", "手机号码", "档案状态", "创建时间", "档案角色"],
    ["姓名", "档案号"],
  );
  const [state, setState] = useState("all");
  const [assignedRole, setAssignedRole] = useState("all");
  const departments = catalogRows(data, "departments");
  const roleOptions = catalogRows(data, "roles");
  const [departmentQuery, setDepartmentQuery] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>(() =>
    directoryFirst && !department ? departments.map((item) => item.id) : [],
  );
  const [current, setCurrent] = useState<ProfileTarget>();
  const [createdId, setCreatedId] = useState<string>();
  const created = data.users.find((item) => item.id === createdId);
  const { term, tree, matches, ancestors, visibleTree } = departmentTree(departments, departmentQuery, collapsed);
  const selected = tree.find(({ item }) => item.id === department);
  const unavailable =
    (!!department && !selected) || (assignedRole !== "all" && !roleOptions.some((item) => item.id === assignedRole));
  const path = selected
    ? [...selected.parents, department].map((id) => names(data.departments, [id])).join(" / ")
    : "用户档案";
  const q = keyword.trim().toLowerCase();
  const source = department ? members(data, department) : data.users;
  const rows = (unavailable ? [] : source).filter(
    (item) =>
      (!actorFilter || actors.get(item.id) === actorFilter) &&
      item.name.toLowerCase().includes(name.trim().toLowerCase()) &&
      (assignedRole === "all" || item.roleIds.includes(assignedRole)) &&
      (state === "all" || item.enabled === (state === "enabled")) &&
      [item.id, item.name, names(data.roles, item.roleIds)].join(" ").toLowerCase().includes(q),
  );
  const table = useTableRows(rows, { 姓名: (item) => item.name, 档案号: (item) => item.id });
  const selection = useDirectorySelection(table.visible, (user) => setCurrent({ user }), !editable);
  function reset() {
    select("");
    setDepartmentQuery("");
    setAssignedRole("all");
    setActorQuery("");
    setName("");
    setKeyword("");
    setState("all");
    table.first();
  }
  if (data.stationId !== station.id) {
    return (
      <Failure failure={{ message: "人员档案与当前站点不符，请重新加载。", conflict: true }} onRefresh={refresh} />
    );
  }
  return (
    <div className="grid min-w-0 items-start gap-3 @3xl:grid-cols-[clamp(180px,20%,260px)_minmax(0,1fr)]">
      {trial && (
        <AccountTrial
          key={`${actorId}-${data.version}`}
          data={data}
          trial={trial}
          refresh={refresh}
          readOnly={readOnly}
        />
      )}
      <aside className={`panel @container overflow-hidden ${directoryFirst ? "order-first" : ""}`}>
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
          <SearchBox
            value={departmentQuery}
            change={setDepartmentQuery}
            label="搜索部门名称或编号"
            placeholder="名称或编号"
          />
          {term && (
            <p role="status" className="text-muted-foreground text-xs leading-5">
              {matches.length ? `匹配 ${matches.length} 个部门` : "未找到匹配的部门"}
            </p>
          )}
        </div>
        <div className="max-h-[55dvh] space-y-1 overflow-auto p-2">
          <Button
            variant={department ? "ghost" : "secondary"}
            onClick={() => {
              select("");
              setDepartmentQuery("");
              table.first();
            }}
            aria-pressed={!department}
            className="w-full justify-start"
          >
            <UsersRound />
            全部成员<span className="ml-auto text-xs tabular-nums">{data.users.length}</span>
          </Button>
          {visibleTree.map(({ item, parents, match }) => {
            const branch = !term && departments.some((d) => d.parentId === item.id);
            return (
              <div
                key={item.id}
                style={{ paddingLeft: `min(${parents.length * 14}px, 30%)` }}
                className="flex items-center"
              >
                {branch ? (
                  <Branch
                    name={choiceName(data.departments, item)}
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
                  className="h-auto min-h-9 min-w-0 flex-1 justify-between px-2 text-left [overflow-wrap:anywhere] whitespace-normal"
                  aria-pressed={department === item.id}
                  onClick={() => {
                    select(item.id);
                    table.first();
                  }}
                >
                  <span className={term && !match ? "text-muted-foreground" : undefined}>
                    {choiceName(data.departments, item)}
                  </span>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    {item.enabled ? members(data, item.id).length : "停用"}
                  </span>
                </Button>
              </div>
            );
          })}
        </div>
      </aside>
      <section className={`panel @container overflow-hidden ${directoryFirst ? "order-first" : ""}`}>
        <ListTools
          label="用户列表"
          summary={`${path} · ${rows.length} 人`}
          refresh={reloadList}
          filtering={Boolean(q || name.trim() || actorFilter || state !== "all" || assignedRole !== "all")}
          onSearch={table.first}
          reset={reset}
          actions={
            <>
              {editable && (
                <>
                  <Button size="sm" onClick={(event) => setCurrent({ trigger: event.currentTarget })}>
                    <UserPlus /> 新增人员档案
                  </Button>
                  {selection.modify}
                </>
              )}
              <ProfileInfo data={data} user={selection.single}>
                <Button type="button" size="sm" variant="outline" title="本页单选档案与角色总览">
                  更多 <ChevronDown />
                </Button>
              </ProfileInfo>
              <RowInfo label="档案人数与创建时间" icon={<Info aria-hidden />}>
                <p>部门人数含下级与兼职，同一人员只计一次。</p>
                <p>创建时间取首次建档记录，未登记时留空。</p>
              </RowInfo>
            </>
          }
          columns={picker}
        >
          <div data-directory-fields="">
            <DirectoryField label="姓名">
              <SearchBox value={name} change={setName} label="姓名" />
            </DirectoryField>
            {list && (
              <DirectoryField label="账号编号">
                <SearchBox
                  value={actorQuery}
                  change={setActorQuery}
                  label="演练账号编号（精确匹配）"
                  placeholder="完整编号"
                />
              </DirectoryField>
            )}
            <DirectoryField label="关键词">
              <SearchBox
                value={keyword}
                change={setKeyword}
                label="搜索姓名、档案号或角色"
                placeholder="姓名、档案号、角色"
              />
            </DirectoryField>
            <DirectoryField label="档案状态">
              <Filter label="全部档案状态" value={state} change={setState} />
            </DirectoryField>
            <DirectoryField label="档案角色">
              <Filter label="全部角色" value={assignedRole} change={setAssignedRole} options={roleOptions} quoteNames />
            </DirectoryField>
          </div>
        </ListTools>
        {unavailable && (
          <p role="status" className="px-4 pb-3 text-sm">
            原选部门或角色已不在现行目录，请重新选择或重置筛选。
          </p>
        )}
        {created && !table.visible.includes(created) && (
          <div role="status" className="bg-muted/50 flex flex-wrap items-center gap-2 px-4 py-2 text-xs">
            新增的虚构档案 {created.name}（{created.id}）不在当前页。
            <Button
              variant="link"
              size="xs"
              onClick={(event) => setCurrent({ user: created, trigger: event.currentTarget })}
            >
              查看新档案
            </Button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table aria-label="虚构人员档案" className="data-table [&_input]:accent-primary [&_input]:size-4">
            <thead>
              <tr>
                {selection.header}
                {shown("档案号") && table.heading("档案号")}
                {list && shown("演练账号编号") && <th>演练账号编号</th>}
                {shown("姓名") && table.heading("姓名")}
                {shown("部门") && <th>部门</th>}
                {shown("手机号码") && <th>手机号码</th>}
                {shown("档案状态") && <th>档案状态</th>}
                {shown("创建时间") && <th>创建时间</th>}
                {shown("档案角色") && <th>档案角色</th>}
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {table.visible.map((item) => (
                <tr key={item.id} className="has-checked:bg-(--series-primary)/8">
                  {selection.cell(item)}
                  {shown("档案号") && <td className="text-muted-foreground min-w-[4em] text-xs">{item.id}</td>}
                  {list && shown("演练账号编号") && (
                    <td className="text-xs">
                      {actors.has(item.id) ? (
                        <span className="font-mono select-all">{actors.get(item.id)}</span>
                      ) : (
                        "本清单未列出"
                      )}
                    </td>
                  )}
                  {shown("姓名") && <td className="font-medium">{item.name}</td>}
                  {shown("部门") && (
                    <td>
                      {names(data.departments, [item.primaryDepartmentId])}
                      {item.otherDepartmentIds.length > 0 && (
                        <p className="text-muted-foreground text-xs">
                          兼任 · {names(data.departments, item.otherDepartmentIds)}
                        </p>
                      )}
                    </td>
                  )}
                  {shown("手机号码") && <td className="text-muted-foreground">未提供</td>}
                  {shown("档案状态") && (
                    <td>
                      {editable ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="px-1 hover:underline"
                          title="在档案中修改状态"
                          aria-label={`${item.name}（${item.id}）的档案状态 · ${item.enabled ? "启用" : "停用"}，打开档案修改`}
                          aria-haspopup="dialog"
                          onClick={(event) => setCurrent({ user: item, focus: "status", trigger: event.currentTarget })}
                        >
                          <State enabled={item.enabled} />
                        </Button>
                      ) : (
                        <State enabled={item.enabled} />
                      )}
                    </td>
                  )}
                  {shown("创建时间") && (
                    <td className="w-[7.5em]">{registrationTime(data.profileCreatedAt?.[item.id])}</td>
                  )}
                  {shown("档案角色") && (
                    <td>
                      <div className="max-w-52 min-w-[3em] whitespace-normal">{names(data.roles, item.roleIds)}</div>
                    </td>
                  )}
                  <td className="text-right">
                    <div data-row-actions="">
                      <ProfileActions data={data} user={item} editable={editable} open={setCurrent} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!data.users.length && <Empty>本站暂无虚构人员档案</Empty>}
        {data.users.length > 0 && !rows.length && (
          <Empty>
            暂无匹配的用户档案
            <Button variant="outline" size="sm" onClick={reset}>
              查看全部成员
            </Button>
          </Empty>
        )}
        {table.pager}
      </section>
      {current && (
        <ProfileDialog
          key={current.user ? current.user.id : "new"}
          data={data}
          {...current}
          linked={current.user && actors.has(current.user.id)}
          readOnly={readOnly}
          refresh={refresh}
          save={save}
          created={setCreatedId}
          close={() => setCurrent(undefined)}
        />
      )}
    </div>
  );
}

const newProfile: Omit<Profile, "id"> = {
  name: "",
  primaryDepartmentId: "",
  otherDepartmentIds: [],
  enabled: false,
  roleIds: [],
};

function ProfileDialog(props: ProfileProps & ProfileTarget & { linked?: boolean }) {
  const { data, user, trigger } = props;
  const { station, role } = useStation();
  const status = useRef<HTMLInputElement>(null);
  const roles = useRef<HTMLLegendElement>(null);
  const initial = user ?? newProfile;
  const [version] = useState(data.version);
  const [name, setName] = useState(initial.name);
  const [primaryDepartmentId, setPrimary] = useState(initial.primaryDepartmentId);
  const [otherDepartmentIds, setOthers] = useState(initial.otherDepartmentIds);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [roleIds, setRoleIds] = useState(initial.roleIds);
  const editable = role === "operator" && !props.readOnly;
  const viewing = user && !editable;
  const departments = viewing ? [] : catalogRows(data, "departments");
  const available = viewing ? [] : catalogRows(data, "roles");
  const otherDepartments = departments.filter((item) => item.id !== primaryDepartmentId && item.enabled);
  const body = { version, name: name.trim(), primaryDepartmentId, otherDepartmentIds, enabled, roleIds };
  const changed =
    enabled !== initial.enabled ||
    !same(roleIds, initial.roleIds) ||
    body.name !== initial.name.trim() ||
    primaryDepartmentId !== initial.primaryDepartmentId ||
    !same(otherDepartmentIds, initial.otherDepartmentIds);
  const form = useProfileSave({
    ...props,
    body,
    dirty: changed || name !== initial.name,
    ready: changed && Boolean(body.name && primaryDepartmentId),
  });
  const { busy, locked, proposed } = form;
  const closeLabel = editable ? "取消" : "关闭";
  const saveLabel = user ? "保存档案" : "确认新增";
  const impact = props.linked
    ? "已绑定本机虚构账号。主部门和兼职部门可能影响可访问站点，停用档案后该账号将无法登录。"
    : usage;
  const current = data.preview.users.find((item) => item.userId === user?.id)?.after;
  const effective = changed ? proposed?.after : current;
  const duplicates = data.users.filter(
    (item) => item.id !== user?.id && item.name.trim().toLowerCase() === body.name.toLowerCase(),
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) form.requestClose();
      }}
    >
      {/* 固定表单起点，异步试算内容变化时不移动上方的勾选项。 */}
      <DialogContent
        className="top-[max(5dvh,calc(50dvh_-_30rem))] max-h-[min(90dvh,60rem)] translate-y-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-y-auto wrap-anywhere sm:max-w-2xl"
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          if (!editable) return focusDirectoryTitle(event);
          if (!props.focus) return;
          const target = props.focus === "status" ? status.current : roles.current;
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1} className={viewing ? "whitespace-pre-wrap" : undefined}>
            {user ? `${editable ? "修改人员档案" : "查看人员档案"} · ${user.name}` : "新增人员档案"}
          </DialogTitle>
          <DialogDescription>
            {station.name} · {user ? `档案号 ${user.id}` : "仅建虚构档案，不创建登录账号或授予权限。"}
            {user && editable && `。${impact}`}
            {viewing && props.linked && " · 已关联本机虚构账号"}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 [scrollbar-gutter:stable] space-y-3 overflow-y-auto overscroll-contain px-1 py-1">
          {viewing ? (
            <ProfileReadout data={data} user={user} />
          ) : (
            <>
              <div className="grid items-start gap-3 sm:grid-cols-2">
                <label htmlFor="org-profile-name" className="grid gap-1.5">
                  <span className="font-medium">用户名称</span>
                  <Input
                    id="org-profile-name"
                    value={name}
                    maxLength={24}
                    required
                    disabled={locked}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="请输入名称"
                    aria-invalid={Boolean(name && !body.name)}
                  />
                  {name && !body.name && (
                    <span role="alert" className="text-destructive">
                      请填写名称
                    </span>
                  )}
                </label>
                <div className="min-w-0 space-y-1.5">
                  <span className="block font-medium">主部门</span>
                  <Select
                    value={primaryDepartmentId}
                    disabled={locked}
                    onValueChange={(id) => {
                      setPrimary(id);
                      setOthers((existing) => existing.filter((other) => other !== id));
                    }}
                  >
                    <SelectTrigger aria-label="主部门" aria-required="true" className={directorySelectClass}>
                      <SelectValue placeholder="请选择主部门" />
                    </SelectTrigger>
                    <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
                      {departments.map((item) => (
                        <SelectItem
                          key={item.id}
                          value={item.id}
                          className="wrap-anywhere whitespace-pre-wrap"
                          disabled={!item.enabled}
                        >
                          {choiceName(data.departments, item)}
                          {!item.enabled && "（停用）"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {otherDepartments.length > 0 && (
                <fieldset className="flex flex-wrap gap-x-4 gap-y-2" disabled={locked}>
                  <legend className="mb-2 font-medium">兼职部门</legend>
                  {otherDepartments.map((item) => (
                    <label className="inline-flex items-center gap-1.5" key={item.id}>
                      <input
                        type="checkbox"
                        className="accent-primary size-4 shrink-0"
                        checked={otherDepartmentIds.includes(item.id)}
                        onChange={() => setOthers(toggle(otherDepartmentIds, item.id))}
                      />
                      {choiceName(data.departments, item)}
                    </label>
                  ))}
                </fieldset>
              )}
              <label className="flex items-center gap-2 font-medium">
                <input
                  ref={status}
                  type="checkbox"
                  className="accent-primary size-4 shrink-0"
                  checked={enabled}
                  disabled={locked}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                启用档案
              </label>
              {user && !enabled && (
                <p className="text-muted-foreground">
                  站点预览不计入此人。{props.linked && "历史、角色分配和账号关联保留。"}
                </p>
              )}
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend
                  ref={roles}
                  tabIndex={-1}
                  className="focus-visible:ring-ring mb-2 font-medium focus-visible:ring-2"
                >
                  {editable ? "分配角色" : "档案角色"}（{roleIds.length}）· 仅供试算
                </legend>
                {!available.length && <p className="text-muted-foreground">暂无档案角色</p>}
                {available.map((item) => (
                  <label
                    key={item.id}
                    className="has-checked:border-primary/40 has-checked:bg-muted/40 flex items-center gap-2 rounded-lg border p-2.5"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary size-4 shrink-0"
                      checked={roleIds.includes(item.id)}
                      disabled={locked || (!item.assignable && !initial.roleIds.includes(item.id))}
                      onChange={() => setRoleIds(toggle(roleIds, item.id))}
                    />
                    <span>
                      {item.name}
                      <span className="text-muted-foreground block">
                        {item.code} · {item.assignable ? scopes[item.scope] : "已停用，不再新分配"}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {initial.roleIds.some(
                (id) => !roleIds.includes(id) && data.roles.some((item) => item.id === id && !item.assignable),
              ) && <p className="text-destructive">将撤销已停用的角色，保存后无法重新分配。</p>}
            </>
          )}
          {(effective || proposed || form.trial.pending || form.trial.failure) && (
            <section className="space-y-1 rounded-lg border p-3" aria-live="polite">
              <h3 className="font-medium">试算结果 · {data.draft ? "已存草案" : "样例基准"}</h3>
              <PreviewStatus {...form.trial} refresh={form.requestRefresh} />
              {!user && proposed && (
                <p className="mt-1 font-medium [overflow-wrap:anywhere]">
                  预计档案号 {proposed.userId} · {enabled ? "启用" : "停用，不计入站点预览"}
                </p>
              )}
              {proposed && (
                <p>
                  {changes[proposed.change]} · {proposed.before.permissions.length} →{" "}
                  {proposed.after.permissions.length} 项动作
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
          )}
          {!viewing && roleIds.length > 0 && <ProfileMenus data={data} roleIds={roleIds} mode="edit" />}
        </div>
        <DialogFooter className="flex-col flex-nowrap sm:flex-col">
          {form.error}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {duplicates.length > 0 && (
              <p
                role="status"
                className="max-h-[12dvh] w-full overflow-y-auto font-medium [overflow-wrap:anywhere] sm:min-w-0 sm:flex-1"
              >
                本站已有同名档案 {duplicates.map((item) => item.id).join("、")}。
                {user ? "请按档案号核对。" : "确认新增会另建档案，请避免重复建档。"}
              </p>
            )}
            <Button variant="outline" onClick={form.requestClose} disabled={busy}>
              {form.unconfirmed ? "关闭并刷新" : closeLabel}
            </Button>
            {form.unconfirmed ? (
              <Button onClick={form.verify} disabled={busy}>
                {busy ? "正在核对…" : "重读调整历史"}
              </Button>
            ) : (
              editable && (
                <Button onClick={form.submit} disabled={locked || !proposed}>
                  {busy ? "正在保存…" : saveLabel}
                </Button>
              )
            )}
          </div>
        </DialogFooter>
      </DialogContent>
      {form.discardDialog}
    </Dialog>
  );
}
