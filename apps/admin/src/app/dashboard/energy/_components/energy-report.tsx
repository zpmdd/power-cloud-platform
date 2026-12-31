"use client";

import { useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot, stationPath } from "@/lib/api";
import { type Day, type Energy, number, reconcile, signed } from "@/lib/power";

import { ExportButton, MonthSelect, PageHeading } from "../../_components/controls";
import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { GenerationControls, matchesMonth } from "../../daily/generation-controls";
import { GenerationHistory, type GenerationMonth } from "../../daily/generation-dialog";
import { DailyTable } from "./daily-table";
import { EnergyOverview } from "./energy-overview";
import { selectedDay } from "./generation-chart";
import { RevisionDialog } from "./revision-dialog";

export type DayView = "edit" | "history";
type MonthlyReport = Energy & { generation?: GenerationMonth | null };

export function EnergyReport({ daily = false }: { daily?: boolean }) {
  const { station, month } = useStation();
  return <ReportMonth key={`${station.id}:${month}`} daily={daily} />;
}

function ReportMonth({ daily }: { daily: boolean }) {
  const { month, role, station, update } = useStation();
  const report = useResource<MonthlyReport>(role, stationPath(station.id, `energy?month=${month}&includeGeneration=1`));
  const [dialog, setDialog] = useState<{ day: Day; view: DayView; trigger?: HTMLElement }>();
  const [selectedDate, setSelectedDate] = useState<string>();
  const raw = report.data;
  const inScope =
    raw?.stationId === station.id &&
    raw.month === month &&
    Number.isSafeInteger(raw.actualKwh) &&
    Number.isSafeInteger(raw.planKwh) &&
    Array.isArray(raw.days) &&
    raw.days.every((day) => day && typeof day.date === "string" && Number.isSafeInteger(day.kwh));
  // 只有已收到的本站月报缺少内嵌计划时，才单独读取旧接口。两次读取无法共用导出版本。
  const legacy = inScope && !Object.hasOwn(raw, "generation");
  const fallback = useResource<GenerationMonth>(
    role,
    legacy ? stationPath(station.id, `generation?month=${month}`) : null,
  );
  const state = legacy ? fallback.data : raw?.generation;
  const mismatch = raw !== undefined && (!inScope || (state !== undefined && !matchesMonth(state, raw)));
  // 旧月报对无计划也返回零。没有存在标记时，优先查月计划，最后才使用旧服务的正值。
  const energy =
    raw && !mismatch && (state || fallback.error)
      ? { ...raw, hasPlan: raw.hasPlan ?? (state ? state.planKwh !== null : raw.planKwh > 0) }
      : undefined;
  const hasRecords = Boolean(energy?.days.length);
  const snapshot = !legacy && isSnapshot(energy?.snapshot) ? energy.snapshot : undefined;
  const selected = energy && !daily ? selectedDay(energy.days, selectedDate) : undefined;
  function open(day: Day, view: DayView) {
    const active = document.activeElement;
    setDialog({ day, view, trigger: view === "history" && active instanceof HTMLElement ? active : undefined });
  }
  function refresh() {
    reload(energy ? selected?.date : selectedDate);
  }
  function reload(date?: string) {
    setSelectedDate(date);
    setDialog(undefined);
    report.reload();
  }

  return (
    <div className="space-y-5">
      <PageHeading title={daily ? "生产日报" : "月度对账"} detail={null} reload={refresh}>
        <span className="text-muted-foreground tabular-nums">
          装机 {number(station.capacityMW)} MW{role !== "operator" && " · 只读"}
        </span>
        <MonthSelect />
        <ExportButton disabled={!hasRecords || !snapshot} snapshot={snapshot} />
      </PageHeading>
      {!energy && (
        <Pending error={mismatch ? "计划或日报已变化，请重新读取本月数据。" : report.error} reload={refresh} />
      )}
      {energy && !snapshot && (
        <p role="status" className="text-muted-foreground text-sm">
          本月版本未核，暂不能导出 CSV。
        </p>
      )}
      {energy && fallback.error && <Pending error={`计划与补录信息暂不可用，${fallback.error}`} reload={refresh} />}
      {energy && state && <GenerationControls data={state} showAmount={daily} refresh={refresh} onFilled={reload} />}
      {energy && !daily && (
        <EnergyOverview energy={energy} selected={selected} selectDate={setSelectedDate} open={open} />
      )}
      {energy && !hasRecords && (
        <div className="panel">
          <Empty>
            本月暂无发电日报 · 0 / {reconcile(energy).daysInMonth} 天
            <Button variant="outline" onClick={() => update({ month: "2026-11" })}>
              查看 2026 年 11 月虚构样例
            </Button>
          </Empty>
        </div>
      )}
      <DailyTable energy={energy} daily={daily} open={open} />
      {energy && hasRecords && (
        <>
          {dialog && dialog.view === "history" && state && (
            <GenerationHistory
              data={state}
              day={dialog.day}
              close={() => setDialog(undefined)}
              refresh={refresh}
              edit={() => setDialog({ ...dialog, view: "edit" })}
            />
          )}
          {dialog && (dialog.view === "edit" || !state) && (
            <RevisionDialog
              day={dialog.day}
              energy={energy}
              view={dialog.view}
              onCloseAutoFocus={
                dialog.trigger && state ? (event) => restoreButtonFocus(dialog.trigger ?? null, event) : undefined
              }
              close={() => setDialog(undefined)}
              refresh={refresh}
              saved={(next) => {
                // 修订回执只有基础月报，必须重新读取包含计划和导出版本的整月数据。
                reload(dialog.day.date);
                toast.success("日报已修订，正在更新月报", {
                  description: `${dialog.day.date} · 月发电量变化 ${signed(next.actualKwh - energy.actualKwh)} kWh`,
                });
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
