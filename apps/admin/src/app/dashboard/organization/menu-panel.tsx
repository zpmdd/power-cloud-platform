import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { type MenuProps, Menus } from "./catalog";
import { useListRefresh } from "./list-tools";
import { LocalMenu } from "./menu-apply";
import { isMenuLayout } from "./menu-navigation";
import { MenuHistory, MenuPreview } from "./menu-review";
import { type MenuEditorProps, type MenuState, useMenuSave } from "./menu-save";
import { WorkspaceMenu } from "./workspace-menu";

type View = { view: string; setView: (value: string) => void };

export function MenuPanel({ report, ...props }: MenuProps & View & { report: (state: MenuState) => void }) {
  const { role, station } = useStation();
  const { data } = props;
  const supported = data.menuLayoutEditing === true && data.stationId === station.id;
  const request = useResource<unknown>(role, supported ? stationPath(station.id, "organization/menu-layout") : null);
  if (!supported)
    return (
      <div className="space-y-3">
        <p className="text-muted-foreground text-sm">
          当前服务仅提供完整菜单目录与岗位查询。请升级服务后再设置和预览虚构导航。
        </p>
        <Menus {...props} />
      </div>
    );
  const layout = request.data;
  if (layout === undefined) return <Pending {...request} />;
  if (!isMenuLayout(layout, data))
    return <Pending error="菜单方案的站点、版本或目录不符，请重新读取。" reload={request.reload} />;
  return <MenuWorkspace {...props} layout={layout} report={report} reload={request.reload} replace={request.replace} />;
}

function MenuWorkspace(props: MenuProps & MenuEditorProps & View) {
  const { data, layout, selected, select, view, setView } = props;
  const { role } = useStation();
  const editor = useMenuSave(props);
  const { draft, source, busy, unconfirmed, editable, failure } = editor;
  const preview = () => setView("preview");
  const locked = unconfirmed || failure?.conflict;
  const directoryFirst = useBusinessView() === "menus" && view === "workspace" && !draft && !locked && !failure;
  const list = useListRefresh("organization/menu-layout", layout, props.replace);
  const refresh = draft || locked ? editor.refresh : list.refresh;
  return (
    <div className="flex min-w-0 flex-col gap-3" inert={list.busy} aria-busy={list.busy}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="panel-title">虚构菜单方案</h2>
          <p className="text-muted-foreground text-xs leading-5">
            菜单版本 V{layout.version} · {layout.savedAt ? timestamp(layout.savedAt) : "初始方案"}
            {role !== "operator" && " · 当前角色对方案只读"} · 保存后需单独应用，岗位权限与电站授权不变。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {draft && !locked && (
            <Button size="sm" variant="outline" disabled={busy} onClick={editor.discard}>
              放弃菜单修改
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={busy} onClick={editor.refresh}>
            重读菜单方案
          </Button>
          {draft && editable && view !== "preview" && (
            <Button size="sm" onClick={preview}>
              预览调整
            </Button>
          )}
        </div>
      </div>
      <LocalMenu key={layout.version} layout={layout} blocked={!!draft || busy || !!locked} />
      {unconfirmed && (
        <div role="alert" className="bg-muted flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm">
          <span>
            菜单 V{layout.version + 1} 保存结果未确认。请重读核对历史，勿重复提交。
            <span className="text-muted-foreground block text-xs">重读只核对方案内容，无法确认由谁保存。</span>
          </span>
          <Button size="sm" disabled={busy || failure?.conflict} onClick={() => void editor.persist()}>
            {busy ? "正在重读…" : "重读核对"}
          </Button>
        </div>
      )}
      <Failure failure={failure} onRefresh={editor.refresh} />
      {list.busy && (
        <p role="status" className="text-muted-foreground order-first text-sm">
          正在刷新菜单…
        </p>
      )}
      <Failure failure={list.failure} onRefresh={refresh} />
      {editor.discardDialog}
      <Tabs
        value={view}
        onValueChange={(value) => !busy && setView(value)}
        className={`min-w-0 gap-3 ${directoryFirst && !list.failure ? "order-first" : ""}`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="max-w-full overflow-x-auto">
            <TabsList aria-label="菜单方案视图">
              <TabsTrigger value="workspace">工作台目录</TabsTrigger>
              <TabsTrigger value="settings">目录与设置</TabsTrigger>
              <TabsTrigger value="preview">导航预览</TabsTrigger>
              <TabsTrigger value="history">方案历史</TabsTrigger>
            </TabsList>
          </div>
          {draft && (
            <span role="status" className="text-xs text-(--series-primary)">
              {source && `按菜单 V${source} 恢复 · `}
              {unconfirmed ? "保存待核对" : "未保存"} · 基于菜单 V{layout.version}
            </span>
          )}
        </div>
        <TabsContent value="workspace" className="min-w-0">
          <WorkspaceMenu nodes={layout.nodes} refresh={busy ? undefined : refresh} />
        </TabsContent>
        <TabsContent value="settings" forceMount className="min-w-0 data-[state=inactive]:hidden">
          <Menus
            data={data}
            selected={selected}
            select={select}
            nodes={draft ?? layout.nodes}
            change={editable ? editor.change : undefined}
            reloadList={busy ? undefined : refresh}
          />
        </TabsContent>
        <TabsContent value="preview">
          <MenuPreview
            data={data}
            selected={selected}
            select={select}
            layout={layout}
            draft={draft}
            busy={busy}
            unconfirmed={unconfirmed}
            save={role === "operator" && !locked ? editor.persist : undefined}
          />
        </TabsContent>
        <TabsContent value="history">
          <MenuHistory
            data={data}
            layout={layout}
            restore={editable ? (nodes, version) => editor.restore(nodes, version, preview) : undefined}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
