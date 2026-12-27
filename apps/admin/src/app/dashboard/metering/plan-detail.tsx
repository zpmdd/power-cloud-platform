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
type Entry = {
  version: number;
  reason: string | null;
  role: Role | null;
  at: string | null;
};
type Revision = Entry & { beforeKwh: number | null; kwh: number };
type ExportRevision = Entry & { before: { kwh: number } | null; after: { kwh: number } };
type Event = Entry &
  (
    | { action: "withdraw"; before: { kwh: number }; after: null }
    | { action: "reentry"; before: null; after: { kwh: number }; reentryOf: number }
  );
type PlanTrace = {
  stationId: string;
  source: "generation" | "export";
  period: string;
  latestVersion: number;
  activeVersion: number | null;
  activeKwh: number | null;
  firstVersion: number | null;
  firstKwh: number | null;
  versions: (Entry & { values: { kwh: number } })[];
  events: Event[];
};

type HistoryProps = {
  source: PlanTrace["source"];
  period: string;
  unit: Unit;
  value: number | null;
  version: number | null;
  changed?: boolean;
  reload?: () => void;
};

function Basis({ entry }: { entry: Entry }) {
  const dated = entry.at && /(?:Z|[+-]\d\d:\d\d)$/.test(entry.at) && Number.isFinite(Date.parse(entry.at));
  return (
    <p className="text-muted-foreground text-xs wrap-anywhere whitespace-pre-wrap">
      {(entry.role && roles[entry.role]?.name) ?? "未记录岗位"} ·{" "}
      {entry.at && dated ? timestamp(entry.at) : "未记录时间"} · {entry.reason?.trim() ? entry.reason : "未记录依据"}
    </p>
  );
}

type History = Pick<PlanTrace, "activeKwh" | "activeVersion" | "versions"> &
  Partial<Pick<PlanTrace, "firstKwh" | "firstVersion" | "events">>;

export function PlanVersions({ history, unit }: { history: History; unit: Unit }) {
  const { activeKwh, activeVersion, firstVersion, firstKwh, versions, events } = history;
  const withdrawals = new Map(
    events?.filter((event) => event.action === "withdraw").map((event) => [event.version, event]),
  );
  const reentries = new Map(
    events?.filter((event) => event.action === "reentry").map((event) => [event.version, event]),
  );
  const start = versions.find((row) => row.version === firstVersion);
  const lastWithdrawal = events?.findLast((event) => event.action === "withdraw");
  const known =
    start &&
    firstKwh === start.values.kwh &&
    activeVersion != null &&
    start.version <= activeVersion &&
    (start.version !== activeVersion || firstKwh === activeKwh) &&
    start.version === (lastWithdrawal?.version ?? 0) + 1 &&
    (start.version === 1 || reentries.has(start.version));
  return (
    <div className="space-y-2 text-sm">
      {activeKwh === null ? (
        <p>当前未填，无有效首版。{withdrawals.has(versions.at(-1)?.version ?? 0) && "末版已撤回，尚未重录。"}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <strong className="text-xl font-semibold">{amount(activeKwh, unit)}</strong>
            <span className="text-muted-foreground text-xs">{unit}</span>
            <span className="ml-auto text-xs font-medium text-(--series-primary)">当前 V{activeVersion}</span>
          </div>
          {activeKwh === 0 && <p className="text-muted-foreground text-xs">已建零计划，不计算完成率</p>}
          <p>{known ? `本段首版 V${start.version} · ${amount(start.values.kwh, unit)} ${unit}` : "本段首版不可核"}</p>
        </>
      )}
      {!events && <p className="text-muted-foreground text-xs">旧服务仅提供原版本记录，未提供分段依据。</p>}
      {versions.length > 0 && (
        <ol className="divide-y border-t" aria-label="计划版本记录">
          {versions
            .slice()
            .reverse()
            .map((entry, index, ordered) => {
              const { version, values } = entry;
              const withdrawal = withdrawals.get(version);
              const reentry = reentries.get(version);
              const prior = ordered[index + 1];
              const revised = prior?.version === version - 1 && !reentry && !withdrawals.has(prior.version);
              return (
                <li key={version} className="space-y-1.5 pt-3 not-last:pb-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] font-medium tabular-nums">
                    <span className="text-(--series-primary)">V{version}</span>
                    {version === 1 && "原始首版"}
                    {reentry && `重录首版（承接 V${reentry.reentryOf} 撤回）`}
                    {revised && (
                      <>
                        修订
                        <span className="text-muted-foreground">{amount(prior.values.kwh, unit)}</span>
                        <ArrowRight aria-label="变更为" className="text-muted-foreground size-3.5" />
                      </>
                    )}
                    <span>
                      {amount(values.kwh, unit)} {unit}
                    </span>
                  </div>
                  <Basis entry={entry} />
                  {withdrawal && (
                    <div className="bg-muted space-y-1 rounded-md p-2">
                      <p>
                        撤回 V{version} · {amount(withdrawal.before.kwh, unit)} {unit} → 未填
                      </p>
                      <Basis entry={withdrawal} />
                    </div>
                  )}
                </li>
              );
            })}
        </ol>
      )}
    </div>
  );
}

function LegacyHistory({ path, source, version, value, unit, reload }: HistoryProps & { path: string }) {
  const { role } = useStation();
  // 旧上网计划未填时没有历史资源。已填的初版也可能没有操作信息。
  const read = source === "generation" || version !== null;
  const log = useResource<(Revision | ExportRevision)[]>(role, read ? `${path}/history` : null);
  if (read && !log.data) return <Pending {...log} />;
  const history = (log.data ?? []).map((entry) =>
    "after" in entry ? { ...entry, beforeKwh: entry.before?.kwh ?? null, kwh: entry.after.kwh } : entry,
  );
  if (source === "export") {
    const initial = version === 1 && !history.length ? value : history[0]?.beforeKwh;
    if (initial != null && (version === 1 || history[0]?.version === 2)) {
      history.unshift({ version: 1, kwh: initial, beforeKwh: null, reason: null, role: null, at: null });
    }
  }
  const last = history.at(-1);
  if (
    (last?.version ?? null) !== version ||
    (last?.kwh ?? null) !== value ||
    history.some((entry, i) => entry.version !== i + 1 || entry.beforeKwh !== (history[i - 1]?.kwh ?? null))
  )
    return <Pending error="计划与历史版本不一致，请刷新后重新读取。" reload={reload ?? log.reload} />;
  const versions = history.map(({ kwh, ...entry }) => ({ ...entry, values: { kwh } }));
  return <PlanVersions unit={unit} history={{ versions, activeKwh: value, activeVersion: version }} />;
}

function validKwh(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000_000;
}

export function PlanHistory(props: HistoryProps) {
  const { station, role } = useStation();
  const { source, period, value, version, changed, unit, reload } = props;
  const generation = source === "generation";
  const path = stationPath(station.id, `${generation ? "generation" : "metering"}/plans/${period}`);
  const result = useResource<PlanTrace>(role, `${path}/trace`);
  const legacy = result.errorStatus === 404 && result.error === (generation ? "发电记录路径不存在" : "资源不存在");
  const trace = result.data;
  if (!legacy) {
    if (!trace) return <Pending {...result} />;
    if (
      trace.stationId !== station.id ||
      trace.period !== period ||
      trace.source !== source ||
      trace.activeVersion !== version ||
      trace.activeKwh !== value ||
      (value === null ? version !== null : !validKwh(value) || version === null || version !== trace.latestVersion) ||
      !Array.isArray(trace.versions) ||
      (trace.versions.at(-1)?.version ?? 0) !== trace.latestVersion ||
      trace.versions.some(
        (entry, i) =>
          !Number.isSafeInteger(entry.version) ||
          entry.version <= (trace.versions[i - 1]?.version ?? 0) ||
          !entry.values ||
          !validKwh(entry.values.kwh),
      ) ||
      !Array.isArray(trace.events) ||
      trace.events.some((event) =>
        event.action === "withdraw"
          ? !event.before || !validKwh(event.before.kwh)
          : event.action !== "reentry" || event.reentryOf !== event.version - 1,
      )
    )
      return <Pending error="计划与原月留痕不符，请刷新后重新核对。" reload={reload ?? result.reload} />;
  }
  return (
    <>
      {changed && (
        <p role="status" className="bg-muted rounded-md p-2 text-xs">
          计划已更新。下方为最新值，请刷新年表同步。
        </p>
      )}
      {trace && <PlanVersions history={trace} unit={unit} />}
      {legacy && <LegacyHistory {...props} path={path} />}
    </>
  );
}

function GenerationPlan({ row, unit }: Props) {
  const { role, station } = useStation();
  const state = useResource<GenerationMonth>(role, stationPath(station.id, `generation?month=${row.month}`));
  const plan = state.data;
  if (!plan) return <Pending {...state} />;
  if (plan.stationId !== station.id || plan.month !== row.month) {
    return <Pending error="发电计划的电站或月份不匹配。" reload={state.reload} />;
  }
  return (
    <PlanHistory
      source="generation"
      period={row.month}
      value={plan.planKwh}
      version={plan.planVersion === 0 ? null : plan.planVersion}
      changed={
        row.metrics.generation.planKwh !== plan.planKwh ||
        (row.generationPlanVersion !== undefined && row.generationPlanVersion !== plan.planVersion)
      }
      unit={unit}
      reload={state.reload}
    />
  );
}

function ExportPlan({ row, unit }: Props) {
  const { role, station, month: workMonth } = useStation();
  const [year, month] = row.month.split("-");
  const path = `metering/annual?year=${year}&startMonth=${month}&endMonth=${month}`;
  const state = useResource<Annual & { stationId: string }>(role, stationPath(station.id, path), workMonth);
  const plan = state.data?.months[0];
  if (!state.data) return <Pending {...state} />;
  if (
    state.data.stationId !== station.id ||
    state.data.year !== year ||
    state.data.months.length !== 1 ||
    plan?.month !== row.month
  )
    return <Pending error="上网计划的电站或月份不匹配。" reload={state.reload} />;
  const value = plan.metrics.export.planKwh;
  return (
    <PlanHistory
      source="export"
      period={row.month}
      value={value}
      version={plan.exportPlanVersion}
      changed={row.exportPlanVersion !== plan.exportPlanVersion || row.metrics.export.planKwh !== value}
      unit={unit}
      reload={state.reload}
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
