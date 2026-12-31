import { useRef, useState } from "react";

import { ChevronDown, History, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { type Energy, number, reconcile } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { EmptyPlanDialog } from "../metering/plan-change";
import type { PlanCheck } from "../metering/plan-trace";
import { GenerationEditor, GenerationHistory, type GenerationMonth } from "./generation-dialog";

export function matchesMonth(data: GenerationMonth | null, energy: Energy) {
  if (!data || !Array.isArray(data.missingDates) || !Number.isSafeInteger(data.planVersion)) return false;
  const { daysInMonth } = reconcile(energy);
  const remaining = new Set(
    Array.from({ length: daysInMonth }, (_, i) => `${energy.month}-${String(i + 1).padStart(2, "0")}`),
  );
  return (
    data.stationId === energy.stationId &&
    data.month === energy.month &&
    (data.planKwh === null ? data.planVersion === 0 : data.planVersion > 0) &&
    (energy.hasPlan === undefined || energy.hasPlan === (data.planKwh !== null)) &&
    (data.planKwh ?? 0) === energy.planKwh &&
    energy.days.every((day) => remaining.delete(day.date)) &&
    data.missingDates.every((date) => remaining.delete(date)) &&
    remaining.size === 0
  );
}

function MissingDates({ dates }: { dates: string[] }) {
  if (!dates.length) return <span className="text-xs text-(--series-secondary)">日报已齐</span>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost">
          缺报 {dates.length} 天<ChevronDown />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-64 max-w-[calc(100vw-1.5rem)] gap-2 overflow-y-auto p-3"
        aria-label="缺报日期"
      >
        <h3 className="text-sm font-medium">{dates[0].slice(0, 7)} 缺报日期</h3>
        <p className="text-sm leading-6 tabular-nums">{dates.map((date) => date.slice(-2)).join("、")} 日</p>
      </PopoverContent>
    </Popover>
  );
}

export function GenerationControls({
  data,
  showAmount,
  refresh,
  onFilled,
}: {
  data: GenerationMonth;
  showAmount: boolean;
  refresh: () => void;
  onFilled: (date: string) => void;
}) {
  const { role, station } = useStation();
  const [action, setAction] = useState<"plan" | "fill" | "history">();
  const planTrigger = useRef<HTMLButtonElement>(null);
  const close = () => setAction(undefined);
  const canWrite = role === "operator";
  const exists = data.planKwh !== null;
  const check: PlanCheck = async (trace, signal) => {
    const report = await jsonRequest<Energy & { generation?: GenerationMonth }>(
      role,
      stationPath(station.id, `energy?month=${data.month}&includeGeneration=1`),
      signal,
    );
    if (
      report.stationId !== station.id ||
      report.month !== data.month ||
      report.planKwh !== trace.activeKwh ||
      !report.generation ||
      !matchesMonth(report.generation, report) ||
      report.generation.planVersion !== trace.activeVersion
    )
      throw new ApiError("月度对账与重录回执不符，请刷新后核对原月。", 409);
    return refresh;
  };
  const editor = (action === "plan" || action === "fill") && (
    <GenerationEditor
      data={data}
      fill={action === "fill"}
      close={close}
      refresh={refresh}
      onFilled={onFilled}
      onCloseAutoFocus={action === "plan" ? (event) => restoreButtonFocus(planTrigger.current, event) : undefined}
    />
  );

  return (
    <section
      className="panel flex flex-wrap items-center justify-between gap-2 px-4 py-3 @xl:px-5"
      aria-label="发电计划与缺报"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="panel-title">发电计划</h2>
        {data.planKwh === null ? (
          <span className="text-muted-foreground text-sm">未填</span>
        ) : (
          <span className="flex flex-wrap items-baseline gap-2 tabular-nums">
            {showAmount && <strong className="text-sm font-semibold">{number(data.planKwh)} kWh</strong>}
            <span className="text-muted-foreground text-xs">V{data.planVersion}</span>
          </span>
        )}
        {exists && (
          <Button
            size="sm"
            variant="ghost"
            onClick={(event) => {
              planTrigger.current = event.currentTarget;
              setAction("history");
            }}
          >
            <History />
            计划历史
          </Button>
        )}
        {canWrite && (
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => {
              planTrigger.current = event.currentTarget;
              setAction("plan");
            }}
          >
            {exists ? <PencilLine /> : <Plus />}
            {exists ? "修订计划" : "新建发电计划"}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <MissingDates dates={data.missingDates} />
        {canWrite && data.missingDates.length > 0 && (
          <Button size="sm" onClick={() => setAction("fill")}>
            <Plus />
            补录日报
          </Button>
        )}
      </div>
      {action === "history" && (
        <GenerationHistory data={data} close={close} refresh={refresh} edit={() => setAction("plan")} />
      )}
      {action === "plan" && !exists ? (
        <EmptyPlanDialog
          source="generation"
          period={data.month}
          unit="kWh"
          close={close}
          refresh={refresh}
          check={check}
        >
          {editor}
        </EmptyPlanDialog>
      ) : (
        editor
      )}
    </section>
  );
}
