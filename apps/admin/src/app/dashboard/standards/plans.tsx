import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, type Plan } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { type DispatchCounts, dispatchLabel } from "../plans/dispatch-counts";
import { currentPlan } from "../plans/plan-data";
import { RowMore } from "../plans/row-more";
import { CatalogRefresh } from "./catalog-tools";
import { PlanAction, planStates } from "./plan-editor";
import { Preview, type PreviewTarget } from "./preview";
import { type Configuration, Picker } from "./shared";

type PlanRow = Configuration & DispatchCounts & { executedCount: number };

export function PlanList() {
  const { station, role, month } = useStation();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [preview, setPreview] = useState<PreviewTarget>();
  const query = new URLSearchParams({ month });
  if (search) query.set("q", search);
  if (status !== "all") query.set("enabled", status);
  const { data, error, reload } = useResource<{ stationId: string; month?: string; items: PlanRow[] }>(
    role,
    stationPath(station.id, `standards/plans?${query}`),
  );
  const mismatch =
    data &&
    (data.stationId !== station.id ||
      (data.month !== undefined && data.month !== month) ||
      data.items.some((plan) => plan.stationId !== station.id));
  const rows = mismatch ? undefined : data?.items.filter(currentPlan);
  function open(plan: Plan, history: boolean) {
    setPreview({ ...plan, kind: "plan", history });
  }

  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-2 p-4">
        <form
          className="flex min-w-0 flex-1 basis-xl flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(q.trim());
          }}
        >
          <label
            htmlFor="standard-plan-search"
            className="text-muted-foreground grid min-w-0 flex-1 basis-56 gap-1.5 text-xs"
          >
            方案名称或生产工作计划
            <Input
              id="standard-plan-search"
              type="search"
              className="text-foreground"
              placeholder="方案名称或生产工作计划"
              aria-label="方案名称或生产工作计划"
              maxLength={80}
              value={q}
              onChange={(event) => setQ(event.target.value)}
            />
          </label>
          <div className="grid min-w-0 basis-36 gap-1.5">
            <span className="text-muted-foreground text-xs">方案状态</span>
            <Picker
              label="筛选方案状态"
              value={status}
              options={{ all: "全部状态", ...planStates }}
              change={setStatus}
            />
          </div>
          <Button type="submit">查询</Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setQ("");
              setSearch("");
              setStatus("all");
            }}
          >
            重置
          </Button>
        </form>
        <CatalogRefresh label="刷新巡检方案" refresh={reload} />
        <PlanAction
          reload={reload}
          saved={({ name }) => {
            setQ(name);
            setSearch(name);
            setStatus("all");
            reload();
          }}
        />
      </div>
      {!rows && <Pending error={mismatch ? "方案列表与当前站点或派单月份不匹配，请刷新。" : error} reload={reload} />}
      {rows?.length === 0 && <Empty>没有符合条件的巡检方案。</Empty>}
      {rows && rows.length > 0 && (
        <>
          <div className="overflow-x-auto">
            <table className="data-table" aria-label="巡检方案">
              <thead>
                <tr>
                  <th>巡检方案 / 生产工作计划</th>
                  <th>执行周期</th>
                  <th className="text-right">计划执行数</th>
                  <th>派单状态</th>
                  <th className="text-right">标准数</th>
                  <th className="text-right">当月派发</th>
                  <th className="text-right">当月执行数</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((plan) => (
                  <tr key={plan.id}>
                    <td className="max-w-80 [overflow-wrap:anywhere] whitespace-normal">
                      <div className="font-medium">
                        {plan.name} · V{plan.version}
                      </div>
                      <div className="text-muted-foreground mt-1 text-xs">{plan.workPlan || "未配置"}</div>
                    </td>
                    <td>{plan.cycle}</td>
                    <td className="text-right">{plan.plannedExecutionCount ?? "—"}</td>
                    <td className={plan.enabled ? "text-(--series-secondary)" : "text-muted-foreground"}>
                      {plan.enabled ? "启用" : "停用"}
                    </td>
                    <td className="text-right">{plan.bindings.length}</td>
                    <td className="max-w-56 text-right whitespace-normal">{dispatchLabel(plan)}</td>
                    <td className="text-right">{plan.executedCount}</td>
                    <td className="text-primary text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="px-2"
                        aria-label={`详情${role === "operator" ? "与更新" : ""} · ${plan.name} · ${plan.id}`}
                        onClick={() => open(plan, false)}
                      >
                        {role === "operator" ? "详情与更新" : "详情"}
                      </Button>
                      {role === "operator" ? (
                        <>
                          <PlanAction id={plan.id} saved={reload} reload={reload} />
                          <RowMore
                            row={`${plan.name} · ${plan.id}`}
                            actions={[{ label: "历史", select: () => open(plan, true) }]}
                          />
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`历史 · ${plan.name} · ${plan.id}`}
                          onClick={() => open(plan, true)}
                        >
                          历史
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
            按首次派单月统计各版本，调期不换月。有效单含归档，曾提交即计执行，退回重提只计一次。详情与历史展示方案全期影响。
          </p>
        </>
      )}
      {preview && <Preview target={preview} close={() => setPreview(undefined)} onChanged={reload} />}
    </section>
  );
}
