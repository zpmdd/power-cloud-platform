import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import type { MenuProps } from "./catalog";
import { catalogRows } from "./catalog-archive-model";
import { Filter } from "./filters";
import { layoutChanges } from "./menu-layout";
import {
  isMenuHistory,
  isMenuNavigation,
  type LayoutNode,
  type MenuLayout,
  menuProjection,
  sameLayout,
} from "./menu-navigation";
import type { Directory, Menu } from "./organization";

export function MenuChanges({ before, after }: { before: LayoutNode[]; after: LayoutNode[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="data-table wrap-anywhere whitespace-normal">
        <thead>
          <tr>
            <th>节点</th>
            <th>调整前</th>
            <th>调整后</th>
          </tr>
        </thead>
        <tbody>
          {layoutChanges(before, after).map((row) => (
            <tr key={row.id}>
              <td className="font-medium">{row.name}</td>
              <td>{row.before}</td>
              <td>{row.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function NavigationList({ title, nodes }: { title: string; nodes: Menu[] }) {
  return (
    <section className="panel min-w-0 overflow-hidden">
      <h3 className="panel-title border-b p-4">
        {title} · {nodes.filter((node) => node.parentId).length} 个入口
      </h3>
      {!nodes.length && <Empty>当前选择下没有可见入口</Empty>}
      {nodes.map((item) =>
        item.parentId === null ? (
          <h4 key={item.id} className="bg-muted/50 px-4 py-2 font-medium">
            {item.sort} · {item.name}
          </h4>
        ) : (
          <div key={item.id} className="space-y-1 py-2 pr-4 pl-7 text-[0.8125rem]">
            <p>
              {item.sort} · {item.name}
            </p>
            <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs wrap-anywhere">
              {Object.entries(item.actions).map(([code, name]) => (
                <span key={code}>
                  {name} <code>{code}</code>
                </span>
              ))}
            </div>
          </div>
        ),
      )}
    </section>
  );
}

export function MenuPreview({
  data,
  selected,
  select,
  layout,
  draft,
  busy,
  unconfirmed,
  save,
}: MenuProps & {
  layout: MenuLayout;
  draft?: LayoutNode[];
  busy: boolean;
  unconfirmed: boolean;
  save?: () => Promise<void>;
}) {
  const { station, role } = useStation();
  const [confirming, setConfirming] = useState(false);
  const submitting = useRef(false);
  function submit() {
    if (!save || submitting.current) return;
    submitting.current = true;
    void save().finally(() => {
      submitting.current = false;
      setConfirming(false);
    });
  }
  const roles = catalogRows(data, "roles");
  const profile = roles.find((r) => r.id === selected);
  const query = profile ? `?roleId=${encodeURIComponent(profile.id)}` : "";
  const unknown = selected !== "all" && !profile;
  const result = useResource<unknown>(
    role,
    unknown ? null : stationPath(station.id, `organization/menu-layout/navigation${query}`),
    String(layout.version),
  );
  const current = isMenuNavigation(result.data, layout, profile) ? result.data : undefined;
  const mismatch = result.data !== undefined && !current;
  const error = mismatch ? "导航的站点、菜单版本或岗位动作不符，请重读菜单方案。" : result.error;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Filter label="全部角色" options={roles} quoteNames value={selected} change={select} />
        <p className="text-muted-foreground flex-1 basis-52 text-xs leading-5">
          {profile ? `${profile.name}（${profile.id}）` : !unknown && "全部岗位动作"}
          {profile && !profile.assignable && " · 已停止新分配"}
          {" · 预览排除停用节点、停用组下的入口和空组，保留方案序号。"}
        </p>
        {draft && save && (
          <Button disabled={busy || !current || unknown} onClick={() => setConfirming(true)}>
            保存菜单方案
          </Button>
        )}
      </div>
      {unknown && <p role="status">原选岗位已不在现行目录，未扩大查询范围，请重新选择。</p>}
      {!unknown && !current && <Pending error={error} reload={result.reload} />}
      {current && !unknown && (
        <div className={draft ? "grid items-start gap-3 @3xl:grid-cols-2" : undefined}>
          <NavigationList title={`${draft ? "调整前" : "当前方案"} · 菜单 V${layout.version}`} nodes={current.nodes} />
          {draft && (
            <NavigationList
              title={unconfirmed ? "提交方案 · 待核对" : "调整后 · 未保存"}
              nodes={menuProjection(draft, profile)}
            />
          )}
        </div>
      )}
      {draft && confirming && save && current && !unknown && (
        <Dialog open onOpenChange={(open) => !busy && !submitting.current && setConfirming(open)}>
          <DialogContent
            className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-2xl"
            showCloseButton={!busy}
          >
            <DialogHeader className="pr-6">
              <DialogTitle>确认保存菜单方案？</DialogTitle>
              <DialogDescription>
                {station.name} · 菜单 V{layout.version} → V{layout.version + 1}
                。保存本站完整方案，含其它岗位和自动顺移的节点。不会自动应用。已应用的旧版本在核对后将恢复为默认导航。
              </DialogDescription>
            </DialogHeader>
            <MenuChanges before={layout.nodes} after={draft} />
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
                返回预览
              </Button>
              <Button disabled={busy} onClick={submit}>
                {busy ? "正在保存并核对…" : "确认保存"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function MenuHistory({
  data,
  layout,
  restore,
}: {
  data: Directory;
  layout: MenuLayout;
  restore?: (nodes: LayoutNode[], version: number) => void;
}) {
  const { station, role } = useStation();
  const result = useResource<unknown>(
    role,
    stationPath(station.id, "organization/menu-layout/history"),
    String(layout.version),
  );
  const history = result.data;
  if (history === undefined) return <Pending {...result} />;
  if (!isMenuHistory(history, layout, data))
    return <Pending error="菜单历史与当前版本或目录不符，请重读菜单方案。" reload={result.reload} />;
  const first = history.at(-1);
  if (!first) return <Empty>正在使用初始方案 V1，本站暂无菜单调整历史</Empty>;
  const versions = [...history, { version: 1, before: null, after: first.before, at: null }];
  return (
    <div className="panel divide-y">
      <p className="text-muted-foreground px-4 py-3 text-xs leading-5">
        菜单版本独立于组织版本。{restore && "恢复会把历史方案放入草稿，预览并确认后另存为新版本，原记录保留。"}
      </p>
      {versions.map(({ version, before, after, at }) => (
        <div key={version} className="flex flex-wrap items-start gap-2 p-4">
          <details className="min-w-0 flex-1 basis-56">
            <summary className="cursor-pointer">
              <strong>菜单 V{version}</strong> · {at ? timestamp(at) : "初始方案"}
              {version === layout.version && " · 当前版本"}
              {before && ` · 调整 ${layoutChanges(before, after).length} 个节点`}
            </summary>
            <div className="mt-3">
              {before ? <MenuChanges before={before} after={after} /> : <p>全部节点启用，采用内置分组与次序。</p>}
            </div>
          </details>
          {restore && version !== layout.version && (
            <Button
              variant="outline"
              size="sm"
              disabled={sameLayout(layout.nodes, after)}
              onClick={() => restore(after, version)}
            >
              {sameLayout(layout.nodes, after) ? "与当前一致" : `按 V${version} 恢复`}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
