"use client";

import { useState } from "react";

import { ChevronRight, Copy, History, PencilLine, Plus, Search } from "lucide-react";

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
import { PlanList } from "./plans";
import { Preview, type PreviewTarget } from "./preview";
import { type Catalog, Items, Picker, type Standard } from "./shared";
import { type StandardEdit, StandardEditor } from "./standard-editor";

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
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [device, setDevice] = useState("all");
  const [plan, setPlan] = useState(allPlans);
  const [selected, setSelected] = useState("");
  const [editing, setEditing] = useState<StandardEdit>();
  const [preview, setPreview] = useState<PreviewTarget>();
  const filters = new URLSearchParams();
  if (search) filters.set("q", search);
  if (device !== "all") filters.set("deviceType", device);
  if (plan.id !== "all") filters.set("planId", plan.id);
  const catalog = useResource<Catalog>(role, stationPath(station.id, `standards?${filters}`));
  const data = catalog.data;
  const options = planChoices(data?.plans, plan);
  const summary = data?.items.find((row) => row.id === selected) ?? data?.items[0];
  const detail = useResource<Standard>(
    role,
    summary ? stationPath(station.id, `standards/${summary.id}?version=${summary.version}`) : null,
  );
  const current = detail.data;
  const linked = data?.plans.filter((row) => row.bindings.some((ref) => ref.id === summary?.id)) ?? [];
  const writable = role === "operator";

  function reset() {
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
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(q.trim());
        }}
      >
        <Input
          type="search"
          className="max-w-xs"
          placeholder="标准名称或编号"
          aria-label="标准名称或编号"
          maxLength={80}
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <div className="w-36">
          <Picker
            label="筛选设备类型"
            value={device}
            change={setDevice}
            options={{
              all: "全部设备类型",
              ...Object.fromEntries(data?.deviceTypes.map((kind) => [kind, kind]) ?? []),
            }}
          />
        </div>
        <div className="w-60 max-w-full">
          <Picker label="筛选关联方案" value={plan.id} change={(id) => setPlan(options[id])} options={options} />
        </div>
        <Button variant="outline" type="submit">
          <Search />
          查询
        </Button>
        <Button variant="ghost" type="button" onClick={reset}>
          重置
        </Button>
        {writable && (
          <Button
            type="button"
            className="@3xl:ml-auto"
            disabled={!data?.deviceTypes.length}
            onClick={() => setEditing({ mode: "new" })}
          >
            <Plus />
            新建标准
          </Button>
        )}
      </form>
      {!data && <Pending {...catalog} />}
      {data && !summary && (
        <div className="panel">
          <Empty>
            没有符合条件的巡检标准。
            {filters.size > 0 && (
              <Button variant="outline" size="sm" onClick={reset}>
                清除筛选
              </Button>
            )}
          </Empty>
        </div>
      )}
      {data && summary && (
        <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(13rem,24%)_minmax(0,1fr)]">
          <section className="panel overflow-hidden">
            <h2 className="panel-title border-b px-4 py-3">标准列表 · {data.items.length}</h2>
            <div className="max-h-64 divide-y overflow-y-auto @4xl:max-h-[64dvh]">
              {data.items.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  aria-pressed={summary.id === row.id}
                  onClick={() => setSelected(row.id)}
                  className="hover:bg-muted/60 aria-pressed:bg-muted flex w-full items-center justify-between gap-1 px-4 py-3 text-left aria-pressed:text-(--series-primary)"
                >
                  <span className="min-w-0 space-y-1">
                    <span className="block font-medium [overflow-wrap:anywhere]">{row.name}</span>
                    <span className="text-muted-foreground block text-xs">
                      {row.deviceType} · {row.itemCount} 项 · V{row.version}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0" />
                </button>
              ))}
            </div>
          </section>
          <section className="panel overflow-hidden">
            {!current && <Pending {...detail} />}
            {current && (
              <>
                <div className="space-y-3 p-4 @xl:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                      <h2 className="panel-title">
                        {current.name} <span className="text-sm text-(--series-primary)">V{current.version}</span>
                      </h2>
                      <p className="text-muted-foreground text-xs">
                        {current.deviceType} · {current.inspectionType} · 排序 {current.sortOrder} ·{" "}
                        {current.items.length} 个项目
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
                            onClick={() => setEditing({ mode: "copy", source: current })}
                          >
                            <Copy />
                            复制
                          </Button>
                          <Button size="sm" onClick={() => setEditing({ mode: "edit", source: current })}>
                            <PencilLine />
                            维护标准
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span>关联方案</span>
                    {!linked.length && <span>尚未引用</span>}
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
                          {row.name} · 引用 V{bound?.version}
                          {bound && bound.version < current.version && ` → 最新 V${current.version}`}
                        </Button>
                      );
                    })}
                  </div>
                </div>
                <Items standard={current} />
                <div className="text-muted-foreground flex flex-wrap justify-between gap-2 border-t px-4 py-3 text-xs">
                  <span className="[overflow-wrap:anywhere]">编号 {current.id}</span>
                  <span>更新于 {timestamp(current.at)}</span>
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {preview && <Preview target={preview} close={() => setPreview(undefined)} onChanged={reload} />}
      {data && writable && editing && (
        <StandardEditor
          edit={editing}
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
  const { station, role, month } = useStation();
  const [tab, setTab] = useState("library");
  const tabs = useSearchTabs("standards", tab, setTab);
  const [refresh, setRefresh] = useState(0);
  if (tabs.pending) return tabs.pending;
  return (
    <div {...tabs.interactions} className="space-y-5">
      <PageHeading
        title="巡检标准"
        reload={() => setRefresh((value) => value + 1)}
        detail={
          <>
            {station.name}
            {role !== "operator" && " · 只读"} ·
            停用方案后不能新派单。新版标准须更新方案引用后才用于新任务，已派任务保持原样。
          </>
        }
      >
        {tab === "plans" && <MonthSelect />}
      </PageHeading>
      <Tabs value={tab} onValueChange={tabs.onValueChange} className="min-w-0 gap-4">
        {tabs.destination}
        <TabsList aria-label="巡检标准与方案">
          <TabsTrigger value="library">标准库</TabsTrigger>
          <TabsTrigger value="plans">巡检方案</TabsTrigger>
        </TabsList>
        <TabsContent value="library" className="min-w-0">
          <Library key={refresh} />
        </TabsContent>
        <TabsContent value="plans" className="min-w-0">
          <PlanList key={month + refresh} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
