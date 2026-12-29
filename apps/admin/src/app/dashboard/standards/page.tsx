"use client";

import { useState } from "react";

import { Copy, History, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useSearchTabs } from "../_components/workspace/safety-tabs";
import { FilterRow } from "../plans/filter-grid";
import { currentPlan } from "../plans/plan-data";
import { CatalogTools } from "./catalog-tools";
import { PlanList } from "./plans";
import { Preview, type PreviewTarget } from "./preview";
import { type Catalog, Picker, referenceStatus, type Standard } from "./shared";
import { type ProjectFocus, type StandardEdit, StandardEditor } from "./standard-editor";
import { ProjectTable, StandardTree, StopReferenceButton, type StopTarget } from "./standard-tables";
import { StopReferences } from "./stop-references";

type PlanChoice = { id: string; label: string; textValue: string };
const allPlans = { id: "all", label: "全部巡检方案", textValue: "全部巡检方案" };

function planChoices(plans: Catalog["plans"] | undefined, selected: PlanChoice) {
  const options: Record<string, PlanChoice> = { all: allPlans };
  // 查询期间保留筛选框中的选项，目录返回后以本站最新状态为准。
  if (!plans) return { ...options, [selected.id]: selected };
  const counts = new Map<string, number>();
  for (const { id, name, enabled } of plans) {
    const label = `「${name}」${enabled === false ? "（已停用）" : ""}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    options[id] = { id, label, textValue: name };
  }
  for (const { id } of plans) {
    const option = options[id];
    if ((counts.get(option.label) ?? 0) > 1) option.label += ` · ${id}`;
  }
  return options;
}

function Library() {
  const { station, role } = useStation();
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [device, setDevice] = useState("all");
  const [plan, setPlan] = useState(allPlans);
  const [selected, setSelected] = useState("");
  const [editing, setEditing] = useState<
    { mode: "new" } | { mode: "edit" | "copy"; id: string; version: number; focus?: ProjectFocus } | undefined
  >(undefined);
  const [preview, setPreview] = useState<PreviewTarget>();
  const [stopping, setStopping] = useState<StopTarget>();
  const filters = new URLSearchParams();
  if (search) filters.set("q", search);
  if (device !== "all") filters.set("deviceType", device);
  if (plan.id !== "all") filters.set("planId", plan.id);
  const catalog = useResource<Catalog>(role, stationPath(station.id, `standards?${filters}`));
  const wrongSite =
    catalog.data &&
    (catalog.data.stationId !== station.id ||
      catalog.data.items.some((row) => row.stationId !== station.id) ||
      catalog.data.plans.some((row) => row.stationId !== station.id));
  const data = wrongSite ? undefined : catalog.data;
  const plans = data?.plans.filter(currentPlan);
  const options = planChoices(plans, plan);
  const summary = data?.items.find((row) => row.id === selected);
  const detail = useResource<Standard>(
    role,
    summary ? stationPath(station.id, `standards/${encodeURIComponent(summary.id)}?version=${summary.version}`) : null,
  );
  const mismatch =
    detail.data &&
    (detail.data.stationId !== station.id ||
      detail.data.id !== summary?.id ||
      detail.data.version !== summary.version ||
      !!detail.data.referenceStopped !== !!summary.referenceStopped);
  const current = mismatch ? undefined : detail.data;
  const linked = plans?.filter((row) => row.bindings.some((ref) => ref.id === summary?.id)) ?? [];
  const writable = role === "operator";
  const maintainable = writable && !current?.referenceStopped;
  const stop = writable && !editing && !preview && !stopping && (!summary || current) ? setStopping : undefined;

  function select(id: string) {
    setEditing(undefined);
    setSelected(id);
  }

  function editStandard(row: Catalog["items"][number] | Standard, focus?: ProjectFocus) {
    setSelected(row.id);
    setEditing({ mode: "edit", id: row.id, version: row.version, focus });
  }

  function copyStandard({ id, version }: Pick<Standard, "id" | "version">) {
    setSelected(id);
    setEditing({ mode: "copy", id, version });
  }

  // 维护或复制未选中的标准时，等该行指定版本返回后再打开。
  let edit: StandardEdit | undefined;
  if (editing?.mode === "new") edit = editing;
  else if (
    editing &&
    current &&
    editing.id === current.id &&
    editing.version === current.version &&
    (editing.mode === "copy" || maintainable)
  ) {
    edit = { ...editing, source: current };
  }

  function reset() {
    select("");
    setQ("");
    setSearch("");
    setDevice("all");
    setPlan(allPlans);
  }
  function reload() {
    setEditing(undefined);
    catalog.reload();
    detail.reload();
  }

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(20rem,32%)_minmax(0,1fr)]">
      <section className="panel col-span-full min-w-0">
        <CatalogTools
          count={data?.items.length}
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          filtered={filters.size > 0}
          pending={q.trim() !== search}
          refresh={edit || preview || stopping ? undefined : reload}
          actions={
            writable && (
              <>
                <Button size="sm" disabled={!data?.deviceTypes.length} onClick={() => setEditing({ mode: "new" })}>
                  <Plus />
                  新增标准
                </Button>
                <StopReferenceButton standard={summary} stop={stop} />
              </>
            )
          }
        >
          <form
            className="flex min-w-0 flex-wrap items-end gap-2 px-4 pb-4"
            onSubmit={(event) => {
              event.preventDefault();
              select("");
              setSearch(q.trim());
            }}
          >
            <FilterRow layout="three">
              <label htmlFor="standard-name-search" className="text-muted-foreground grid min-w-0 gap-1 text-xs">
                标准名称或编号
                <Input
                  id="standard-name-search"
                  className="text-foreground"
                  type="search"
                  placeholder="请输入关键字"
                  aria-label="标准名称或编号"
                  maxLength={80}
                  value={q}
                  onChange={(event) => setQ(event.target.value)}
                />
              </label>
              <div className="grid min-w-0 gap-1">
                <span className="text-muted-foreground text-xs">设备类型</span>
                <Picker
                  label="筛选设备类型"
                  value={device}
                  change={(value) => {
                    select("");
                    setDevice(value);
                  }}
                  options={{
                    all: "全部设备类型",
                    ...Object.fromEntries(data?.deviceTypes.map((kind) => [kind, kind]) ?? []),
                  }}
                />
              </div>
              <div className="grid min-w-0 gap-1">
                <span className="text-muted-foreground text-xs">关联方案</span>
                <Picker
                  label="筛选关联方案"
                  value={plan.id}
                  change={(id) => {
                    select("");
                    setPlan(options[id]);
                  }}
                  options={options}
                />
              </div>
            </FilterRow>
            <Button type="submit" variant="outline">
              查询
            </Button>
            <Button variant="outline" type="button" onClick={reset}>
              重置
            </Button>
          </form>
        </CatalogTools>
      </section>
      <section className="panel min-w-0 overflow-hidden">
        {!data && (
          <Pending error={wrongSite ? "标准目录与当前站点不符，请重新加载。" : catalog.error} reload={catalog.reload} />
        )}
        {data &&
          (data.items.length ? (
            <StandardTree
              rows={data.items}
              filtered={filters.size > 0}
              selected={selected}
              select={select}
              edit={writable ? editStandard : undefined}
              copy={writable ? copyStandard : undefined}
              stop={stop}
            />
          ) : (
            <Empty>
              没有符合条件的巡检标准。
              {filters.size > 0 && (
                <Button variant="outline" size="sm" onClick={reset}>
                  清除筛选
                </Button>
              )}
            </Empty>
          ))}
      </section>
      <section className="panel overflow-hidden">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="panel-title">巡检项目{current && ` · ${current.items.length}`}</h2>
          {maintainable && current && (
            <Button
              variant="outline"
              size="sm"
              disabled={current.items.length >= 30}
              onClick={() => editStandard(current, "add")}
            >
              <Plus />
              新增项目
            </Button>
          )}
        </div>
        {summary && !current ? (
          <Pending
            error={mismatch ? "标准与当前站点、编号、版本或引用状态不符，请重新加载。" : detail.error}
            reload={mismatch ? reload : detail.reload}
          />
        ) : (
          <>
            {current && (
              <div className="space-y-2 border-b px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                    <h3 className="font-medium">
                      {current.name} <span className="text-(--series-primary)">V{current.version}</span>
                    </h3>
                    {summary && <p className="text-sm">{referenceStatus(summary)}</p>}
                    <p className="text-muted-foreground text-xs">
                      {current.groupName && `${current.groupName} · `}
                      {current.deviceType} · {current.inspectionType} · 排序 {current.sortOrder}
                      {current.inspectionAreas && ` · ${current.inspectionAreas.join("、")}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setPreview({ id: current.id, name: current.name, kind: "standard", history: true })
                      }
                    >
                      <History />
                      版本历史
                    </Button>
                    {writable && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          title="仅打开复制草稿，保存前不写入"
                          onClick={() => copyStandard(current)}
                        >
                          <Copy />
                          复制为草稿
                        </Button>
                        {maintainable && (
                          <Button size="sm" variant="outline" onClick={() => editStandard(current)}>
                            <PencilLine />
                            维护标准
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span>现行关联方案（{linked.length}）</span>
                  {!linked.length && <span>暂无现行引用</span>}
                  {linked.map((row) => {
                    const bound = row.bindings.find((ref) => ref.id === current.id);
                    return (
                      <Button
                        key={row.id}
                        variant="link"
                        size="xs"
                        className="h-auto max-w-full px-0 text-left whitespace-normal text-(--series-primary)"
                        onClick={() => setPreview({ id: row.id, name: row.name, kind: "plan", history: false })}
                      >
                        {row.name} · {row.id} · 方案 V{row.version}（{row.enabled ? "启用" : "停用"}） ·
                        {current.referenceStopped ? "沿用" : "引用"}标准 V{bound?.version}
                        {!current.referenceStopped &&
                          bound &&
                          bound.version < current.version &&
                          ` → 最新 V${current.version}`}
                      </Button>
                    );
                  })}
                </div>
              </div>
            )}
            <ProjectTable
              standard={current}
              edit={maintainable && current ? (focus) => editStandard(current, focus) : undefined}
            />
            {current && (
              <div className="text-muted-foreground flex flex-wrap justify-between gap-2 border-t px-4 py-3 text-xs">
                <span className="[overflow-wrap:anywhere]">编号 {current.id}</span>
                <span>更新于 {timestamp(current.at)}</span>
              </div>
            )}
          </>
        )}
      </section>
      {preview && <Preview target={preview} close={() => setPreview(undefined)} onChanged={reload} />}
      {writable && stopping && stopping.standard.stationId === station.id && (
        <StopReferences
          {...stopping}
          stale={!data?.items.includes(stopping.standard)}
          close={() => setStopping(undefined)}
          reload={reload}
        />
      )}
      {data && writable && edit && (
        <StandardEditor
          edit={edit}
          deviceTypes={data.deviceTypes}
          close={() => setEditing(undefined)}
          reload={reload}
          saved={(record) => {
            reset();
            setSelected(record.id);
            reload();
          }}
        />
      )}
    </div>
  );
}

export default function Page() {
  const { role, month } = useStation();
  const [tab, setTab] = useState("library");
  const tabs = useSearchTabs("standards", tab, setTab);
  if (tabs.pending) return tabs.pending;
  return (
    <div {...tabs.interactions} className="space-y-4">
      <PageHeading title="巡检标准" detail={role === "operator" ? null : "只读"}>
        {tab === "plans" && <MonthSelect />}
      </PageHeading>
      <Tabs value={tab} onValueChange={tabs.onValueChange} className="min-w-0 gap-4">
        {tabs.destination}
        <TabsList
          aria-label="巡检标准与方案"
          className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto [&_button]:min-h-8"
        >
          <TabsTrigger value="library">标准库</TabsTrigger>
          <TabsTrigger value="plans">巡检方案</TabsTrigger>
        </TabsList>
        <TabsContent value="library" className="min-w-0">
          <Library />
        </TabsContent>
        <TabsContent value="plans" className="min-w-0">
          <PlanList key={month} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
