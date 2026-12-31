"use client";

import { Suspense, useId, useRef, useState } from "react";

import { ArrowLeft, ChevronDown, Info } from "lucide-react";

import { BusinessContext, useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { roles } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { MenuDestination } from "../_components/workspace/menu-application";
import { Departments, Roles } from "./catalog";
import { CatalogArchive } from "./catalog-archive";
import { type ArchiveTarget, catalogRows, validArchiveCatalog } from "./catalog-archive-model";
import { validTree } from "./department-model";
import { useDraftFocus } from "./directory-actions";
import { type DraftState, Grants } from "./grants";
import { History } from "./history";
import { RowInfo, useListRefresh } from "./list-tools";
import { MenuPanel } from "./menu-panel";
import type { MenuState } from "./menu-save";
import { actionNames, type Department, type Directory, type Plan } from "./organization";
import styles from "./organization.module.css";
import { organizationView } from "./organization-view";
import type { StationEditState } from "./station-draft-editor";
import { StationTrial } from "./station-trial";
import { Users } from "./users";

const panels: Record<string, string> = {
  users: "用户管理",
  departments: "部门管理",
  roles: "角色管理",
  menus: "菜单管理",
  grants: "电站授权",
  history: "调整历史",
};

function LoginActions({ data }: { data: Directory }) {
  const { role, stations } = useStation();
  const actions = data.loginActions?.[role];
  const guide = data.loginGuide?.version === 2 ? data.loginGuide : undefined;
  const plans = Object.values(guide?.productionPlans?.[role] ?? {});
  const canImport =
    guide?.dispatchImportAction === "production.assign" && actions?.includes(guide.dispatchImportAction);
  const describe = (prefix: string) => actionNames(data, actions?.filter((code) => code.startsWith(prefix)) ?? []);
  return (
    <section className="space-y-3 border-t pt-3">
      <p>
        {localIdentity ? "本机账号" : "演示角色"} · 可访问 {stations.map((site) => site.id).join("、")}
      </p>
      {actions ? (
        <>
          <dl className="space-y-2">
            <div>
              <dt className="font-medium">设备登记</dt>
              <dd>{describe("device.")}</dd>
            </div>
            <div>
              <dt className="font-medium">生产方案</dt>
              <dd>{plans.length ? plans.join("、") : "未列出方案操作"}</dd>
            </div>
            <div>
              <dt className="font-medium">生产申请与工单</dt>
              <dd>{describe("production.")}</dd>
              {canImport && <dd>可下载工单 CSV 样表、预检和导入。确认后直接下达，不走可选执行前预审。</dd>}
            </div>
          </dl>
          <p className="text-muted-foreground">
            {guide ? "权限说明第 2 版" : "权限说明基础版"} · 可用操作取决于单据状态。保存草案不改变登录权限。
          </p>
        </>
      ) : (
        <p>当前服务未提供登录权限说明，请在业务页面查看。</p>
      )}
    </section>
  );
}

export default function Page() {
  const { station, stations, role } = useStation();
  const resource = useResource<Directory>(role, stationPath(station.id, "organization"));
  const list = useListRefresh("organization", resource.data, resource.replace);
  const view = useBusinessView();
  const initial = organizationView(view);
  const [tab, setTab] = useState<string>(initial.tab);
  const links = useId();
  const [showPanels, setShowPanels] = useState(false);
  const [origin, setOrigin] = useState<{ tab: "roles" | "departments"; button: HTMLButtonElement } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const [stationTab, setStationTab] = useState(initial.stationTab);
  const stationTabs = useDraftFocus('[role="tab"][aria-selected="true"]');
  const [stationDepartment, setStationDepartment] = useState("");
  const [stationState, setStationState] = useState<StationEditState>("clean");
  const [kind, setKind] = useState<keyof Plan>("departmentIds");
  const [department, setDepartment] = useState("");
  const [departmentEditor, setDepartmentEditor] = useState<Department | "new">();
  const [archive, setArchive] = useState<{
    data: Directory;
    target: ArchiveTarget;
    trigger: HTMLButtonElement | null;
  }>();
  const [menuRole, setMenuRole] = useState("all");
  const [menuView, setMenuView] = useState(view === "menus" ? "workspace" : "settings");
  const [menuState, setMenuState] = useState<MenuState>("clean");
  const { data, reload, replace } = resource;
  const [draftState, setDraftState] = useState<DraftState>("clean");
  const drafting = draftState !== "clean";
  const menuDirty = menuState !== "clean";
  const menuBusy = menuState === "saving";
  const saving = draftState === "saving";
  const readOnly = saving || draftState === "unverified";
  let notice = "请回到电站授权，保存或撤销本站草案后再离开。";
  if (saving) notice = "正在保存本站草案，部门、角色和人员档案暂时只读。";
  if (draftState === "unverified")
    notice = "草案保存结果未确认，部门、角色和人员档案暂时只读。请刷新数据，按操作类型和草案内容核对调整历史。";
  let menuNotice = "请回到菜单管理，保存或放弃菜单修改后再离开。";
  if (menuBusy) menuNotice = "正在保存或核对菜单方案，请稍候。";
  if (menuState === "unverified") menuNotice = "菜单保存结果未确认，请先在菜单管理中重读核对。";
  const grantWarning =
    draftState === "unverified"
      ? "草案保存结果未确认。继续将清除输入并重读本站目录，请核对调整历史中的草案版本与内容，勿重复提交。"
      : "重新加载将放弃本站授权草案未保存的修改，包括个人提议。";
  const menuWarning =
    menuState === "unverified"
      ? "菜单保存结果未确认。继续将清除菜单输入，请核对方案历史，勿重复提交。"
      : "重新加载将放弃未保存的菜单修改。";
  const stationDirty = stationState !== "clean";
  const stationReview = stationState === "unverified" || stationState === "review";
  const stationLocked = stationState === "saving" || stationState === "unverified";
  let stationNotice = data?.stationDrafts ? "请先保存或撤销部门电站拟选。" : "请先清空临时试选或撤销修改。";
  if (stationState === "saving") stationNotice = "正在核对部门电站草案，请稍候。";
  if (stationReview) stationNotice = "部门电站草案待核对，请先重读存档，勿重复提交。";
  const stationWarning = stationReview
    ? "继续将放弃部门电站的本次拟选和核对信息，不会撤回可能已保存的草案。"
    : "继续将放弃当前部门尚未保存的电站拟选。";
  const stationDiscard = useDiscardChanges(stationDirty, stationWarning);
  function leaveStation(proceed: () => void) {
    if (!stationLocked) stationDiscard.confirmDiscard(proceed);
  }
  function changeTab(value: string) {
    if (value !== tab && !departmentEditor && !menuBusy && !archive)
      leaveStation(() => {
        setTab(value);
        setOrigin(null);
        if (value === origin?.tab) requestAnimationFrame(() => restoreButtonFocus(origin.button));
      });
  }
  useScopeChangeNotice(
    [drafting && notice, menuDirty && menuNotice, stationDirty && stationNotice].filter(Boolean).join(""),
    { navigation: true },
  );
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    drafting || menuDirty || stationDirty,
    [drafting && grantWarning, menuDirty && menuWarning, stationDirty && stationWarning].filter(Boolean).join(""),
  );
  function refresh() {
    if (saving || menuBusy || stationLocked || archive) return;
    confirmDiscard(() => {
      setDraftState("clean");
      setMenuState("clean");
      setStationState("clean");
      setDepartmentEditor(undefined);
      reload();
    });
  }
  const reloadList = drafting || menuDirty || departmentEditor || stationDirty || archive ? undefined : list.refresh;
  function openArchive(target: ArchiveTarget, trigger: HTMLButtonElement | null) {
    if (data?.catalogArchive && !archive && !list.busy && !departmentEditor && !saving && !menuBusy && !stationDirty)
      setArchive({ data, target, trigger });
  }
  if (archive && archive.data !== data) setArchive(undefined);
  if (data && !validArchiveCatalog(data))
    return <Pending error="目录留档状态待核对，请重读本站目录。" reload={refresh} />;
  if (
    data &&
    (data.stationId !== station.id ||
      !Array.isArray(data.departments) ||
      (data.departmentEditing === true &&
        (!Number.isSafeInteger(data.version) ||
          data.version < 1 ||
          !data.preview ||
          data.preview.version !== data.version ||
          ("stationId" in data.preview && data.preview.stationId !== station.id))) ||
      (data.departments.length > 0 && !validTree(data.departments, station.id)))
  ) {
    return <Pending error="组织目录的站点、版本或部门层级不符，请重新加载。" reload={reload} />;
  }
  const returnTo = origin?.tab ?? (view && tab !== initial.tab ? initial.tab : undefined);
  const viewingRole = tab === "menus" && (menuView === "settings" || menuView === "preview") && menuRole !== "all";
  const target =
    data &&
    (viewingRole
      ? catalogRows(data, "roles").find((item) => item.id === menuRole)
      : tab === "users" && department && catalogRows(data, "departments").find((item) => item.id === department));
  const roleTitle = menuView === "preview" ? "菜单管理 · 导航预览" : "菜单管理 · 角色权限";
  const userTitle = tab === "users" && target ? "用户管理 · 部门成员" : panels[tab];
  const panelTitle = viewingRole ? roleTitle : userTitle;
  const showLogin = !!data?.departments.length && (tab === "grants" || tab === "menus");
  const locked = list.busy || !!departmentEditor || menuBusy || stationLocked || !!archive;
  return (
    <div className={styles.directory} aria-busy={list.busy}>
      <Suspense fallback={null}>
        <MenuDestination section="organization" current={tab} onSelect={changeTab} />
      </Suspense>
      {/* 页内面板只更新标题，工作台入口与业务上下文保持不变。 */}
      <BusinessContext.Provider value={undefined}>
        <PageHeading
          title={view || origin ? panelTitle : "组织与授权"}
          reload={locked || saving ? undefined : refresh}
          detail={
            <>
              {target && (
                <strong className="text-foreground">
                  {target.name}（{target.id}）
                </strong>
              )}
              {role !== "operator" && (target ? " · 组织目录只读" : "组织目录只读")}
            </>
          }
        >
          {data && (
            <RowInfo label={showLogin ? `当前登录权限 · ${roles[role].name}` : "组织版本"} icon={<Info aria-hidden />}>
              <p>
                {station.name} · 组织 V{data.version}
              </p>
              {tab === "history" && <p>仅含保存记录，早期历史未补录。</p>}
              {showLogin && tab === "grants" && stationTab === "draft" && (
                <p>草案试算时，下级继承上级，主职与兼职范围合并。角色需同时匹配部门与数据范围。</p>
              )}
              {showLogin && <LoginActions data={data} />}
            </RowInfo>
          )}
          {returnTo && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              ref={back}
              disabled={locked}
              onClick={() => changeTab(returnTo)}
            >
              <ArrowLeft aria-hidden />
              返回{panels[returnTo]}
            </Button>
          )}
          {view && !!data?.departments.length && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locked}
              aria-controls={links}
              aria-expanded={showPanels}
              onClick={() => setShowPanels(!showPanels)}
            >
              页内切换
              {!showPanels &&
                (menuDirty || drafting || stationDirty) &&
                (stationReview || menuState === "unverified" || draftState === "unverified"
                  ? " · 待核对"
                  : " · 未保存")}
              <ChevronDown aria-hidden className={showPanels ? "rotate-180" : undefined} />
            </Button>
          )}
        </PageHeading>
      </BusinessContext.Provider>
      {readOnly && (
        <p role="status" className="bg-muted rounded-lg p-3 text-sm">
          {notice}
        </p>
      )}
      {discardDialog}
      {stationDiscard.discardDialog}
      {archive && archive.data === data && (
        <CatalogArchive
          data={archive.data}
          target={archive.target}
          trigger={archive.trigger}
          readOnly={drafting || menuDirty || stationDirty}
          close={() => setArchive(undefined)}
          replace={replace}
          refresh={reload}
        />
      )}
      {list.busy && (
        <p role="status" className="text-muted-foreground text-sm">
          正在刷新列表…
        </p>
      )}
      <Failure failure={list.failure} onRefresh={reloadList} />
      {!data && <Pending {...resource} />}
      {data && !data.departments.length && <Empty>本站暂无组织档案</Empty>}
      {data && data.departments.length > 0 && (
        <Tabs inert={list.busy || !!archive} value={tab} onValueChange={changeTab} className="min-w-0 gap-4">
          <div id={links} hidden={!!view && !showPanels} className="overflow-x-auto border-b">
            <TabsList variant="line" aria-label="组织与授权" className="mb-0.5 gap-3">
              <TabsTrigger value="users">用户管理</TabsTrigger>
              <TabsTrigger value="departments">部门管理</TabsTrigger>
              <TabsTrigger value="roles">角色管理</TabsTrigger>
              <TabsTrigger value="menus">
                菜单管理
                {menuDirty && (
                  <span className="text-xs text-(--series-primary)">
                    {menuState === "unverified" ? "待核对" : "未保存"}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="grants">
                电站授权{drafting && <span className="text-xs text-(--series-primary)">未保存</span>}
              </TabsTrigger>
              <TabsTrigger value="history">调整历史</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="users" className="min-w-0">
            <Users
              data={data}
              readOnly={readOnly}
              save={replace}
              refresh={refresh}
              department={department}
              reloadList={reloadList}
              select={setDepartment}
            />
          </TabsContent>
          <TabsContent
            value="roles"
            forceMount={origin?.tab === "roles" || undefined}
            className="min-w-0 data-[state=inactive]:hidden"
          >
            <Roles
              data={data}
              openArchive={openArchive}
              reloadList={reloadList}
              readOnly={readOnly}
              save={replace}
              refresh={refresh}
              inspect={(id, button) => {
                setMenuView("settings");
                setMenuRole(id);
                setOrigin({ tab: "roles", button });
                setTab("menus");
                requestAnimationFrame(() => back.current?.focus());
              }}
            />
          </TabsContent>
          <TabsContent
            value="menus"
            forceMount={menuDirty || undefined}
            className="min-w-0 data-[state=inactive]:hidden"
          >
            <MenuPanel
              data={data}
              view={menuView}
              setView={setMenuView}
              selected={menuRole}
              select={setMenuRole}
              report={setMenuState}
              reloadList={reloadList}
            />
          </TabsContent>
          <TabsContent
            value="departments"
            forceMount={origin?.tab === "departments" || undefined}
            className="min-w-0 data-[state=inactive]:hidden"
          >
            <Departments
              data={data}
              openArchive={openArchive}
              reloadList={reloadList}
              editing={departmentEditor}
              edit={setDepartmentEditor}
              save={replace}
              refresh={refresh}
              readOnly={drafting}
              inspect={(id, button) => {
                setDepartment(id);
                setOrigin({ tab: "departments", button });
                setTab("users");
                requestAnimationFrame(() => back.current?.focus());
              }}
            />
          </TabsContent>
          <TabsContent value="grants" forceMount className="min-w-0 data-[state=inactive]:hidden">
            <Tabs
              value={stationTab}
              onValueChange={(next) => leaveStation(() => setStationTab(next))}
              className="min-w-0 gap-4"
            >
              <div className="max-w-full overflow-x-auto">
                <TabsList aria-label="电站授权视图" ref={stationTabs.region}>
                  <TabsTrigger value="draft" disabled={stationLocked}>
                    本站授权草案{drafting && " · 未保存"}
                  </TabsTrigger>
                  <TabsTrigger value="trial" disabled={saving}>
                    {data.stationDrafts === true ? "按部门选站" : "按部门试选电站"}
                    {stationReview ? " · 待核对" : stationDirty && " · 未保存"}
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="draft" forceMount className="min-w-0 data-[state=inactive]:hidden">
                <Grants
                  data={data}
                  save={replace}
                  refresh={refresh}
                  onEdit={setDraftState}
                  kind={kind}
                  setKind={setKind}
                />
              </TabsContent>
              <TabsContent value="trial" className="min-w-0">
                {tab === "grants" && stationTab === "trial" && (
                  <StationTrial
                    key={JSON.stringify([role, station.id, stations.map((s) => s.id)])}
                    data={data}
                    id={stationDepartment}
                    select={setStationDepartment}
                    guard={{ report: setStationState, leave: leaveStation }}
                    locked={stationLocked}
                    readOnly={readOnly}
                    showDraft={(target) =>
                      leaveStation(() => {
                        setKind(target);
                        setStationTab("draft");
                        stationTabs.restore();
                      })
                    }
                  />
                )}
              </TabsContent>
            </Tabs>
          </TabsContent>
          <TabsContent value="history" className="min-w-0">
            <History key={data.version} data={data} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
