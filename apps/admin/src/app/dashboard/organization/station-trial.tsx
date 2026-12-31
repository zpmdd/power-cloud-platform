import { useCallback, useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Station, timestamp } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import type { SiteProfile } from "../stations/profile";
import { authorizedProfile } from "../stations/trial-station";
import { catalogRows } from "./catalog-archive-model";
import { focusDirectoryTitle, useDraftFocus } from "./directory-actions";
import { DirectoryField } from "./directory-tools";
import { Branch, SearchBox } from "./filters";
import { ancestry, choiceName, type Directory, toggle } from "./organization";
import { departmentTree } from "./organization-view";
import { matchesSelection, type StationDraftInput, savedChoice, savedRange, toggleMatches } from "./station-draft";
import { type StationGuard, useStationDraft } from "./station-draft-editor";

export function StationTrial({
  data,
  id,
  select,
  guard,
  locked,
  readOnly,
  showDraft,
}: {
  data: Directory;
  id: string;
  select: (id: string) => void;
  guard: StationGuard;
  locked: boolean;
  readOnly: boolean;
  showDraft: (kind: "roleIds" | "userIds") => void;
}) {
  const { station, stations } = useStation();
  const group = useId();
  const departments = catalogRows(data, "departments");
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(() => {
    const active = departments.find((item) => item.id === id);
    const ancestors = active ? ancestry(data.departments, active) : [];
    return departments.map((item) => item.id).filter((key) => !ancestors.includes(key));
  });
  const [aliases, setAliases] = useState(new Map<string, string | null>());
  const record = useCallback((id: string, alias: string | null) => {
    setAliases((old) => (old.get(id) === alias ? old : new Map(old).set(id, alias)));
  }, []);
  const { term, visibleTree } = departmentTree(departments, query, collapsed);
  const department = departments.find((item) => item.id === id && item.enabled);
  const options = stationOptions(stations);
  const sites = department ? options.sites.filter((site) => options.selectable(site.id)) : [];
  if (data.stationId !== station.id) {
    return <p role="alert">组织档案与当前电站不一致，请刷新后重试。</p>;
  }
  if (!departments.some((item) => item.enabled)) return <Empty>本站暂无启用的部门，无法试选电站</Empty>;

  return (
    <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-[clamp(240px,27%,340px)_minmax(0,1fr)]">
      <section className="panel">
        <div className="space-y-2 border-b p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="panel-title bg-muted rounded-md px-3 py-1.5">部门</h2>
            <Button variant="ghost" size="sm" disabled={locked} onClick={() => showDraft("roleIds")}>
              角色 · 本站草案
            </Button>
            <Button variant="ghost" size="sm" disabled={locked} onClick={() => showDraft("userIds")}>
              用户 · 本站提议
            </Button>
          </div>
          <SearchBox label="搜索部门名称或编号" placeholder="名称或编号" value={query} change={setQuery} />
          {id && !department && (
            <p role="status" className="text-xs">
              原选部门已不在现行启用目录，请重新选择。
            </p>
          )}
        </div>
        <fieldset className="max-h-[55dvh] min-w-0 space-y-1 overflow-auto p-2">
          <legend className="sr-only">选择本站部门</legend>
          {visibleTree.map(({ item, parents, match }) => (
            <div
              key={item.id}
              style={{ paddingLeft: `min(${parents.length * 14}px, 30%)` }}
              className="has-checked:bg-muted/70 flex items-center gap-1 rounded-lg"
            >
              {!term && departments.some((d) => d.parentId === item.id) ? (
                <Branch
                  name={choiceName(data.departments, item)}
                  open={!collapsed.includes(item.id)}
                  toggle={() => setCollapsed(toggle(collapsed, item.id))}
                />
              ) : (
                <span className="size-6 shrink-0" />
              )}
              <label className="hover:has-enabled:bg-accent flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 pr-2 has-enabled:cursor-pointer">
                <input
                  type="radio"
                  name={group}
                  className="accent-primary size-4 shrink-0"
                  disabled={!item.enabled || locked}
                  checked={department?.id === item.id}
                  onChange={() => guard.leave(() => select(item.id))}
                />
                <span className={term && !match ? "text-muted-foreground wrap-anywhere" : "wrap-anywhere"}>
                  {choiceName(data.departments, item)}
                  <span className="text-muted-foreground block text-xs">
                    {item.code} · {item.enabled ? item.kind : "已停用"}
                  </span>
                </span>
              </label>
            </div>
          ))}
          {!visibleTree.length && <Empty>没有匹配的部门</Empty>}
        </fieldset>
      </section>
      {sites.map((site) => (
        <StationAlias key={site.id} site={site} record={record} />
      ))}
      <StationChoices
        key={JSON.stringify([department?.id, data.version])}
        guard={guard}
        data={data}
        departmentId={department?.id ?? ""}
        readOnly={readOnly}
        sites={sites}
        aliases={aliases}
        label={department && choiceName(data.departments, department)}
      />
    </div>
  );
}

function StationAlias({ site, record }: { site: Station; record: (id: string, alias: string | null) => void }) {
  const { role } = useStation();
  const { data, error } = useResource<SiteProfile>(role, stationPath(site.id, "sites"));
  useEffect(() => {
    if (data !== undefined || error)
      record(
        site.id,
        data && authorizedProfile(site, data) && typeof data.ownerAlias === "string" ? data.ownerAlias : null,
      );
  }, [data, error, site, record]);
  return null;
}

function StationSave({
  input,
  station,
  sites,
  label,
  previous,
  save,
}: {
  input?: StationDraftInput;
  station: Station;
  sites: Station[];
  label: string;
  previous?: string[];
  save: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={!input}>
          保存部门电站草案
        </Button>
      </DialogTrigger>
      {input && (
        <DialogContent
          onOpenAutoFocus={focusDirectoryTitle}
          className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle tabIndex={-1}>
              {input.stationIds.length ? "确认保存部门电站草案？" : "确认保存为空草案？"}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {station.name}（{station.id}） · {label} · 目录 V{input.organizationVersion} ·
              {input.version ? ` 修订草案 V${input.version}` : " 首次保存"}
              。仅保存虚构核对记录，不改变所属部门或实际访问范围。
            </DialogDescription>
          </DialogHeader>
          <p>
            已选 {input.stationIds.length} / {sites.length} 站。含筛选外电站，未勾选的记为未选。
          </p>
          <ul className="divide-y">
            {sites.map((site) => (
              <li key={site.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span className="min-w-0 wrap-anywhere">
                  {site.name}（{site.id}）
                </span>
                <span>
                  {previous && !previous.includes(site.id) && "上版未提供 · "}
                  {input.stationIds.includes(site.id) ? "选中" : "未选"}
                </span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              继续编辑
            </Button>
            <Button
              onClick={() => {
                setOpen(false);
                save();
              }}
            >
              {input.stationIds.length ? "确认保存草案" : "确认保存为空草案"}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function StationChoices({
  label,
  data,
  departmentId,
  guard,
  readOnly,
  sites,
  aliases,
}: {
  label?: string;
  data: Directory;
  departmentId: string;
  guard: StationGuard;
  readOnly: boolean;
  sites: Station[];
  aliases: ReadonlyMap<string, string | null>;
}) {
  const { station, stations, role } = useStation();
  const [query, setQuery] = useState("");
  const owner = data.departments.find((item) => item.id === data.ownerDepartmentId);
  const supported = data.stationDrafts === true;
  const complete =
    Boolean(departmentId) &&
    data.fictional === true &&
    sites.length === stations.length &&
    sites.some((site) => site.id === station.id);
  const search = useDraftFocus('input[type="search"]');
  const editor = useStationDraft(
    {
      stationId: station.id,
      departmentId,
      organizationVersion: data.version,
      candidateStationIds: sites.map((site) => site.id),
    },
    supported,
    complete,
    readOnly,
    {
      report: guard.report,
      leave: (proceed) =>
        guard.leave(() => {
          proceed();
          search.restore();
        }),
    },
  );
  const { current, selected, editable, review } = editor;
  const ready = !!departmentId && (!supported || !!current);
  const term = query.trim().toLowerCase();
  const region = (site: Station) => [site.region?.province?.name, site.region?.city?.name].filter(Boolean).join(" / ");
  const matches = sites.filter((site) =>
    [site.name, site.id, aliases.get(site.id), region(site)].some((text) => text?.toLowerCase().includes(term)),
  );
  const chosen = sites.filter((site) => selected.includes(site.id));
  const selectionLabel = current?.partial ? "可见已选" : "当前选择";
  const added = selected.filter((id) => !editor.stored.includes(id)).length;
  const removed = editor.stored.filter((id) => !selected.includes(id)).length;
  const all = matches.length > 0 && matches.every((site) => selected.includes(site.id));
  const pending = sites.some((site) => !aliases.has(site.id));
  if (!stations.length) return <Empty>当前登录暂无可见电站</Empty>;

  return (
    <section className="panel min-w-0">
      <div className="space-y-2 border-b p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title wrap-anywhere">
            {supported ? "选站草案" : "临时试选"}
            {label && ` · ${label}`}
            {supported && (role !== "operator" || readOnly) && " · 只读"}
          </h2>
          {supported && departmentId && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={editor.loading || editor.busy || !complete}
                onClick={editor.reload}
              >
                {review ? "重读核对" : "重读草案"}
              </Button>
              {role === "operator" && label && (
                <StationSave
                  input={editor.input}
                  label={label}
                  sites={sites}
                  station={station}
                  previous={current?.draft?.coveredStationIds}
                  save={editor.save}
                />
              )}
            </div>
          )}
        </div>
        <div className="max-w-lg" ref={search.region}>
          <DirectoryField label="电站检索">
            <SearchBox
              label="电站名称、编号、业主简称或地区"
              placeholder="名称、编号、业主或地区"
              value={query}
              change={setQuery}
            />
          </DirectoryField>
        </div>
        {!supported && <p className="text-muted-foreground text-sm">切换或离开后清空，不改变实际授权。</p>}
        <div role="status" className="text-sm leading-6">
          {departmentId && editor.pending}
          {current && (
            <p>
              {review && !review.latest && "上次读取 · "}
              {current.savedAt && `草案 V${current.version} · ${timestamp(current.savedAt)} · `}
              {savedRange(current)}
              {current.partial && "，不能覆盖存档。"}
            </p>
          )}
          {editor.busy ? "正在核对部门电站草案，请稍候…" : editor.message}
          {review && !editor.busy && (
            <div className="bg-muted space-y-1 rounded-md p-3">
              <p>
                本次拟选基于 V{review.input.version}，已保留 {selected.length} 站。
                {review.receipt && `本次回执 V${review.receipt.version}。`}
              </p>
              {review.latest ? (
                <>
                  <p>
                    {matchesSelection(review.latest, review.input)
                      ? "当前存档与拟选一致。"
                      : "当前存档与拟选未能确认一致。"}
                    未核实本次保存，请对照各行的存档和拟选。
                  </p>
                  <Button variant="outline" size="sm" onClick={editor.adopt}>
                    放弃本次拟选，采用重读结果
                  </Button>
                </>
              ) : (
                <p>{review.message}</p>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="data-table" aria-label="部门电站核对表">
          <thead className="bg-background sticky top-0 z-10">
            <tr>
              <th>电站名称</th>
              <th title="取自电站档案的业主别名">业主简称</th>
              <th>所在地区</th>
              <th className="text-center">
                所属部门<span className="block">（本站只读）</span>
              </th>
              <th>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    aria-label="全选筛选结果"
                    className="accent-primary size-4 shrink-0"
                    disabled={!editable || !matches.length || pending}
                    checked={all}
                    onChange={() =>
                      editor.change(
                        toggleMatches(
                          selected,
                          matches.map((site) => site.id),
                        ),
                      )
                    }
                  />
                  全选筛选结果
                </label>
              </th>
            </tr>
          </thead>
          <tbody>
            {ready &&
              matches.map((site) => (
                <tr key={site.id}>
                  <td>
                    {site.name}
                    <p className="text-muted-foreground text-xs">
                      {site.id}
                      {site.id === station.id && " · 本站"}
                    </p>
                  </td>
                  <td>{aliases.has(site.id) ? (aliases.get(site.id) ?? "未提供") : "读取中…"}</td>
                  <td>{region(site) || "未提供"}</td>
                  <td className="text-center">
                    {site.id === station.id && owner ? (
                      <input
                        className="size-4"
                        type="checkbox"
                        disabled
                        checked={departmentId === owner.id}
                        aria-label="所选部门为本站管理部门"
                      />
                    ) : (
                      "未提供"
                    )}
                  </td>
                  <td>
                    <label className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        aria-label={`本次拟选${site.name} · ${site.id}`}
                        className="accent-primary size-4 shrink-0"
                        disabled={!editable}
                        checked={selected.includes(site.id)}
                        onChange={() => editor.change(toggle(selected, site.id))}
                      />
                      {current ? savedChoice(current, site.id) : "临时试选"}
                    </label>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {!departmentId && <Empty>请先选择本站部门，尚未读取电站范围</Empty>}
      {ready &&
        !matches.length &&
        (pending ? (
          <Empty>正在读取业主简称…</Empty>
        ) : (
          <Empty>
            未找到匹配的电站
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery("");
                search.restore();
              }}
            >
              清除搜索
            </Button>
          </Empty>
        ))}
      {ready && (
        <div className="space-y-2 border-t p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium" aria-live="polite">
              {review || editor.dirty ? "本次拟选" : selectionLabel} · {chosen.length} 站
              {editor.dirty && !review && ` · 未保存（新增 ${added}，移除 ${removed}）`}
              {chosen.some((site) => !matches.includes(site)) && " · 含筛选外电站"}
            </h3>
            {editable && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!chosen.length}
                  onClick={() => {
                    editor.change([]);
                    search.restore();
                  }}
                >
                  清空全部拟选
                </Button>
                <Button variant="outline" size="sm" disabled={!editor.dirty} onClick={editor.adopt}>
                  撤销修改
                </Button>
              </div>
            )}
          </div>
          {chosen.length ? (
            <ul className="divide-y">
              {chosen.map((site) => (
                <li key={site.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                  <span className="wrap-anywhere">
                    {site.name}（{site.id}）
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {current ? savedChoice(current, site.id) : "仅本次预览 · 未保存"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-xs">
              {current?.partial ? "仅显示可核对的站点，未提供部分未知。" : "当前未勾选电站"}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
