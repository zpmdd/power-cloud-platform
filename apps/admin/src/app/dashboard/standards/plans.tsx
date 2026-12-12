import { useState } from "react";

import { History, PencilLine, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, type Plan } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Issued, PlanDiff } from "./changes";
import { Preview, type PreviewTarget } from "./preview";
import {
  type Catalog,
  type Configuration,
  type EditorActions,
  OrderButtons,
  Picker,
  type PlanImpact,
  SaveDialog,
} from "./shared";

type PlanRow = Configuration & { taskCount: number; executedCount: number };
const states = { true: "启用", false: "停用" };
const cycles = ["每日", "每周", "每月", "每季", "每年"];

function PlanEditor({ impact, catalog, ...actions }: EditorActions & { impact: PlanImpact; catalog: Catalog }) {
  const { plan } = impact;
  const [workPlan, setWorkPlan] = useState(plan.workPlan);
  const [cycle, setCycle] = useState(plan.cycle);
  const [enabled, setEnabled] = useState(plan.enabled);
  const [bindings, setBindings] = useState(plan.bindings);
  const candidates = catalog.items.filter(
    (row) =>
      (row.itemCount > 0 || plan.bindings.some((ref) => ref.id === row.id)) &&
      !bindings.some((ref) => ref.id === row.id),
  );
  const proposal = { ...plan, workPlan: workPlan.trim(), cycle, enabled, bindings, version: plan.version + 1 };
  const changed =
    proposal.workPlan !== plan.workPlan ||
    cycle !== plan.cycle ||
    enabled !== plan.enabled ||
    JSON.stringify(bindings) !== JSON.stringify(plan.bindings);
  const names = new Map([...catalog.items, ...plan.standards].map((row) => [row.id, row.name]));
  return (
    <SaveDialog
      {...actions}
      title="配置巡检方案"
      path={`standards/plans/${plan.id}`}
      canSave={bindings.length > 0 && changed}
      detail={`${plan.name} · 保存后立即生效。停用将阻止新派单，周期不触发自动派单。`}
      body={{ version: plan.version, workPlan: workPlan.trim(), cycle, enabled, bindings }}
    >
      <Issued impact={impact} />
      <div className="space-y-1.5">
        <Label htmlFor="work-plan">生产工作计划（演示名称）</Label>
        <Input
          id="work-plan"
          required
          maxLength={80}
          value={workPlan}
          onChange={(event) => setWorkPlan(event.target.value)}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <span className="font-medium">执行周期</span>
          <Picker
            label="执行周期"
            options={Object.fromEntries(cycles.map((value) => [value, value]))}
            value={cycle}
            change={setCycle}
          />
        </div>
        <div className="space-y-1.5">
          <span className="font-medium">派单状态</span>
          <Picker
            label="派单状态"
            options={states}
            value={String(enabled)}
            change={(value) => setEnabled(value === "true")}
          />
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="font-medium">引用标准 · {bindings.length} / 12</h3>
        <p className="text-muted-foreground text-xs">
          新任务按下列顺序生成项目。已有标准保留引用版本，请在方案详情中单独确认更新。
        </p>
        {bindings.map((ref, index) => {
          const pinned = plan.standards.find((row) => row.id === ref.id && row.version === ref.version);
          const latest = catalog.items.find((row) => row.id === ref.id);
          const name = pinned?.name ?? latest?.name ?? ref.id;
          return (
            <div key={ref.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
              <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
                <div>
                  {index + 1}. {name} · V{ref.version}
                </div>
                <div className="text-muted-foreground text-xs">
                  {pinned?.deviceType ?? latest?.deviceType} · {pinned?.items.length ?? latest?.itemCount} 项
                </div>
              </div>
              {latest && latest.version > ref.version && (
                <span className="text-muted-foreground text-xs">
                  最新 V{latest.version}
                  {!latest.itemCount && " · 暂无项目"}
                </span>
              )}
              <OrderButtons label={name} rows={bindings} index={index} update={setBindings} />
            </div>
          );
        })}
        {bindings.length < 12 && candidates.length > 0 && (
          <Picker
            label="添加标准"
            value="add"
            options={{
              add: "选择要添加的标准",
              ...Object.fromEntries(
                candidates.map((row) => {
                  const old = plan.standards.find((standard) => standard.id === row.id);
                  return [
                    row.id,
                    old ? `恢复 ${old.name} · V${old.version}` : `${row.name} · V${row.version} · ${row.itemCount} 项`,
                  ];
                }),
              ),
            }}
            change={(id) => {
              const source = candidates.find((row) => row.id === id);
              if (source)
                setBindings([
                  ...bindings,
                  plan.bindings.find((ref) => ref.id === id) ?? { id, version: source.version },
                ]);
            }}
          />
        )}
        {!bindings.length && (
          <p role="alert" className="text-destructive text-sm">
            请至少引用一项有巡视项目的标准。
          </p>
        )}
      </div>
      {changed && (
        <section className="space-y-2">
          <h3 className="font-medium">保存前核对</h3>
          <PlanDiff before={plan} after={proposal} names={names} />
        </section>
      )}
    </SaveDialog>
  );
}

function LoadPlanEditor({ id, ...actions }: EditorActions & { id: string }) {
  const { station, role } = useStation();
  const catalog = useResource<Catalog>(role, stationPath(station.id, "standards"));
  const detail = useResource<PlanImpact>(role, stationPath(station.id, `standards/plans/${id}/impact`));
  if (catalog.data && detail.data) return <PlanEditor catalog={catalog.data} impact={detail.data} {...actions} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) actions.close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>配置巡检方案</DialogTitle>
          <DialogDescription>{station.name} · 读取方案和最新标准</DialogDescription>
        </DialogHeader>
        <Pending
          error={catalog.error ?? detail.error}
          reload={() => {
            catalog.reload();
            detail.reload();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

export function PlanList() {
  const { station, role, month } = useStation();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [preview, setPreview] = useState<PreviewTarget>();
  const [editing, setEditing] = useState<string>();
  const query = new URLSearchParams({ month });
  if (search) query.set("q", search);
  if (status !== "all") query.set("enabled", status);
  const plans = useResource<{ items: PlanRow[] }>(role, stationPath(station.id, `standards/plans?${query}`));
  function reload() {
    setEditing(undefined);
    plans.reload();
  }
  function open(plan: Plan, history: boolean) {
    setPreview({ ...plan, kind: "plan", history });
  }

  return (
    <section className="panel overflow-hidden">
      <form
        className="flex flex-wrap items-center gap-2 p-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(q.trim());
        }}
      >
        <Input
          type="search"
          className="max-w-sm"
          placeholder="方案名称或生产工作计划"
          aria-label="方案名称或生产工作计划"
          maxLength={80}
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <div className="w-32">
          <Picker label="筛选方案状态" value={status} options={{ all: "全部状态", ...states }} change={setStatus} />
        </div>
        <Button type="submit" variant="outline">
          <Search />
          查询
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setQ("");
            setSearch("");
            setStatus("all");
          }}
        >
          重置
        </Button>
      </form>
      {!plans.data && <Pending {...plans} />}
      {plans.data?.items.length === 0 && <Empty>没有符合条件的巡检方案。</Empty>}
      {plans.data && plans.data.items.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="data-table" aria-label="巡检方案">
              <thead>
                <tr>
                  <th>巡检方案 / 生产工作计划</th>
                  <th>执行周期</th>
                  <th>派单状态</th>
                  <th>标准数</th>
                  <th className="text-right">派单数</th>
                  <th className="text-right">执行数</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {plans.data.items.map((plan) => (
                  <tr key={plan.id}>
                    <td className="max-w-80 [overflow-wrap:anywhere] whitespace-normal">
                      <div className="font-medium">
                        {plan.name} · V{plan.version}
                      </div>
                      <div className="text-muted-foreground mt-1 text-xs">{plan.workPlan || "未配置"}</div>
                    </td>
                    <td>{plan.cycle}</td>
                    <td className={plan.enabled ? "text-(--series-secondary)" : "text-muted-foreground"}>
                      {plan.enabled ? "启用" : "停用"}
                    </td>
                    <td>{plan.bindings.length}</td>
                    <td className="text-right">{plan.taskCount}</td>
                    <td className="text-right">{plan.executedCount}</td>
                    <td className="text-right">
                      <Button size="sm" variant="ghost" onClick={() => open(plan, false)}>
                        {role === "operator" ? "详情与更新" : "详情"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => open(plan, true)}>
                        <History />
                        历史
                      </Button>
                      {role === "operator" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-(--series-primary)"
                          onClick={() => setEditing(plan.id)}
                        >
                          <PencilLine />
                          配置
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground border-t px-4 py-3 text-xs leading-relaxed">
            {monthLabel(month)}
            按派单月统计，包含各版本任务。执行数为至少提交过一次的任务数，退回后再提交只计一次。周期不触发自动派单。
          </p>
        </>
      )}
      {preview && <Preview target={preview} close={() => setPreview(undefined)} onChanged={reload} />}
      {editing && role === "operator" && (
        <LoadPlanEditor key={editing} id={editing} close={() => setEditing(undefined)} saved={reload} reload={reload} />
      )}
    </section>
  );
}
