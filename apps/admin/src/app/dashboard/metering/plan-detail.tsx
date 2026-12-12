import { ArrowRight, FileText, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, type Role, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import type { GenerationMonth } from "../daily/generation-dialog";
import { type Annual, amount, type PlanRow, type Unit } from "./metering";

type Props = { row: PlanRow; unit: Unit };
type Revision = {
  version: number;
  beforeKwh: number | null;
  kwh: number;
  reason: string | null;
  role: Role | null;
  at: string | null;
};
type ExportRevision = Omit<Revision, "beforeKwh" | "kwh"> & {
  before: { kwh: number } | null;
  after: { kwh: number };
};

function Versions({
  unit,
  value,
  version,
  history,
  changed,
  reload,
}: {
  unit: Unit;
  value: number | null;
  version: number | null;
  history: Revision[];
  changed: boolean;
  reload: () => void;
}) {
  const last = history.at(-1);
  const mismatch =
    (last?.version ?? 0) !== (version ?? 0) ||
    (last?.kwh ?? null) !== value ||
    history.some((entry, i) => entry.version !== i + 1 || entry.beforeKwh !== (history[i - 1]?.kwh ?? null));
  if (mismatch) return <Pending error="计划与历史版本不一致，请重新读取。" reload={reload} />;
  return (
    <>
      {changed && (
        <p role="status" className="bg-muted rounded-md p-2 text-xs">
          计划已更新。下方为最新值，请刷新年表同步。
        </p>
      )}
      {value === null ? (
        <p className="text-muted-foreground py-3">本月尚未建立计划</p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <strong className="text-xl font-semibold">{amount(value, unit)}</strong>
            <span className="text-muted-foreground text-xs">{unit}</span>
            <span className="ml-auto text-xs font-medium text-(--series-primary)">当前 V{version}</span>
          </div>
          {value === 0 && <p className="text-muted-foreground text-xs">已建零计划，不计算完成率</p>}
          <ol className="divide-y border-t" aria-label="计划版本记录">
            {history
              .slice()
              .reverse()
              .map((entry) => (
                <li key={entry.version} className="space-y-1.5 pt-3 not-last:pb-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] font-medium tabular-nums">
                    <span className="text-(--series-primary)">V{entry.version}</span>
                    {entry.beforeKwh !== null && (
                      <>
                        <span className="text-muted-foreground">{amount(entry.beforeKwh, unit)}</span>
                        <ArrowRight aria-label="变更为" className="text-muted-foreground size-3.5" />
                      </>
                    )}
                    <span>
                      {amount(entry.kwh, unit)} {unit}
                    </span>
                  </div>
                  {entry.reason && (
                    <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                      <span className="text-muted-foreground mr-2 text-xs">
                        {entry.version === 1 ? "新建原因" : "变更原因"}
                      </span>
                      {entry.reason}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {entry.role || entry.at
                      ? [
                          entry.version === 1 ? "新建" : "修订",
                          entry.role && roles[entry.role].name,
                          entry.at && timestamp(entry.at),
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "原有计划，未记录操作人和时间"}
                  </p>
                </li>
              ))}
          </ol>
        </>
      )}
    </>
  );
}

function GenerationPlan({ row, unit }: Props) {
  const { role, station } = useStation();
  const state = useResource<GenerationMonth>(role, stationPath(station.id, `generation?month=${row.month}`));
  const log = useResource<Revision[]>(role, stationPath(station.id, `generation/plans/${row.month}/history`));
  function reload() {
    state.reload();
    log.reload();
  }
  const plan = state.data;
  if (!plan || !log.data) return <Pending error={state.error ?? log.error} reload={reload} />;
  if (plan.stationId !== station.id || plan.month !== row.month) {
    return <Pending error="发电计划的电站或月份不匹配。" reload={reload} />;
  }
  return (
    <Versions
      value={plan.planKwh}
      version={plan.planVersion}
      history={log.data}
      changed={row.metrics.generation.planKwh !== plan.planKwh}
      unit={unit}
      reload={reload}
    />
  );
}

function ExportPlan({ row, unit }: Props) {
  const { role, station, month: workMonth } = useStation();
  const [year, month] = row.month.split("-");
  const path = `metering/annual?year=${year}&startMonth=${month}&endMonth=${month}`;
  const state = useResource<Annual & { stationId: string }>(role, stationPath(station.id, path), workMonth);
  const plan = state.data?.months[0];
  const valid =
    state.data?.stationId === station.id &&
    state.data.year === year &&
    state.data.months.length === 1 &&
    plan?.month === row.month;
  // 上网计划未建时历史接口返回 404，先读取所选月的当前版本。
  const log = useResource<ExportRevision[]>(
    role,
    valid && plan?.exportPlanVersion != null ? stationPath(station.id, `metering/plans/${row.month}/history`) : null,
  );
  function reload() {
    state.reload();
    log.reload();
  }
  if (!state.data) return <Pending error={state.error} reload={reload} />;
  if (!valid || !plan) return <Pending error="上网计划的电站或月份不匹配。" reload={reload} />;
  const version = plan.exportPlanVersion;
  const value = plan.metrics.export.planKwh;
  if (version !== null && !log.data) return <Pending error={log.error} reload={reload} />;
  const history: Revision[] = (log.data ?? []).map(({ before, after, ...entry }) => ({
    ...entry,
    beforeKwh: before?.kwh ?? null,
    kwh: after.kwh,
  }));
  // 上网初版没有操作记录时，只展示接口返回的原值，不补造操作信息。
  const initial = version === 1 && !history.length ? value : history[0]?.beforeKwh;
  if (initial != null && (version === 1 || history[0]?.version === 2)) {
    history.unshift({ version: 1, kwh: initial, beforeKwh: null, reason: null, role: null, at: null });
  }
  return (
    <Versions
      value={value}
      version={version}
      history={history}
      changed={row.exportPlanVersion !== version || row.metrics.export.planKwh !== value}
      unit={unit}
      reload={reload}
    />
  );
}

export function PlanDetail({ row, unit, refresh }: Props & { refresh: () => void }) {
  const { station } = useStation();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="xs" aria-label={`查看 ${row.month} 发电和上网计划详情`}>
          <FileText />
          计划详情
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] min-w-0 grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{monthLabel(row.month)}计划详情</DialogTitle>
          <DialogDescription>{station.name} · 只读 · 两项计划独立编号，按版本从新到旧排列。</DialogDescription>
        </DialogHeader>
        <div className="grid items-start gap-3 sm:grid-cols-2">
          <section className="min-w-0 space-y-3 rounded-lg border p-3">
            <h3 className="font-medium">发电计划</h3>
            <GenerationPlan row={row} unit={unit} />
          </section>
          <section className="min-w-0 space-y-3 rounded-lg border p-3">
            <h3 className="font-medium">上网计划</h3>
            <ExportPlan row={row} unit={unit} />
          </section>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" onClick={refresh}>
              <RefreshCw />
              刷新年表
            </Button>
          </DialogClose>
          <DialogClose asChild>
            <Button>关闭</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
