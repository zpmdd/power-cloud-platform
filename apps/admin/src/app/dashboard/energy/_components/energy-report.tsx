"use client";

import { useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Day, type Energy, number, reconcile, signed } from "@/lib/power";

import { ExportButton, MonthSelect, PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { GenerationControls, matchesMonth } from "../../daily/generation-controls";
import { GenerationHistory, type GenerationMonth } from "../../daily/generation-dialog";
import { DailyTable } from "./daily-table";
import { EnergyOverview } from "./energy-overview";
import { RevisionDialog } from "./revision-dialog";

export type DayView = "edit" | "history";

export function EnergyReport({ daily = false }: { daily?: boolean }) {
  const { month } = useStation();
  return <ReportMonth key={month} daily={daily} />;
}

function ReportMonth({ daily }: { daily: boolean }) {
  const { month, role, station, update } = useStation();
  const report = useResource<Energy>(role, stationPath(station.id, `energy?month=${month}`));
  const generation = useResource<GenerationMonth>(role, stationPath(station.id, `generation?month=${month}`));
  const [dialog, setDialog] = useState<{ day: Day; view: DayView }>();
  const state = generation.data;
  const raw = report.data;
  const mismatch = raw && (raw.stationId !== station.id || raw.month !== month || (state && !matchesMonth(state, raw)));
  // 旧月报对无计划也返回零。没有存在标记时，优先查月计划，最后才使用旧服务的正值。
  const energy = raw && {
    ...raw,
    hasPlan: raw.hasPlan ?? (state ? state.planKwh !== null : raw.planKwh > 0),
  };
  const hasRecords = Boolean(energy?.days.length);
  const ready = !mismatch && Boolean(state ?? generation.error);
  function open(day: Day, view: DayView) {
    setDialog({ day, view });
  }
  function refresh() {
    setDialog(undefined);
    report.reload();
    generation.reload();
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title={daily ? "生产日报" : "月度对账"}
        detail={
          <>
            {station.name} · 装机 {number(station.capacityMW)} MW{role !== "operator" && " · 只读"}
          </>
        }
        reload={refresh}
      >
        <MonthSelect />
        <ExportButton disabled={!hasRecords || mismatch} />
      </PageHeading>
      {(!energy || !ready) && (
        <Pending error={mismatch ? "计划或日报已变化，请重新读取本月数据。" : report.error} reload={refresh} />
      )}
      {energy && generation.error && <Pending error={`计划与补录信息暂不可用，${generation.error}`} reload={refresh} />}
      {energy && state && !mismatch && <GenerationControls data={state} showAmount={daily} refresh={refresh} />}
      {energy && ready && !daily && <EnergyOverview energy={energy} open={open} />}
      {energy && ready && !hasRecords && (
        <div className="panel">
          <Empty>
            该站本月暂无发电日报，已报 0 / {reconcile(energy).daysInMonth} 天，暂不计算完成率和偏差。
            <Button variant="outline" onClick={() => update({ month: "2026-11" })}>
              查看 2026 年 11 月样例
            </Button>
          </Empty>
        </div>
      )}
      {energy && ready && hasRecords && (
        <>
          <DailyTable energy={energy} daily={daily} open={open} />
          {dialog && dialog.view === "history" && state && (
            <GenerationHistory
              data={state}
              day={dialog.day}
              close={() => setDialog(undefined)}
              refresh={refresh}
              edit={() => open(dialog.day, "edit")}
            />
          )}
          {dialog && (dialog.view === "edit" || !state) && (
            <RevisionDialog
              day={dialog.day}
              energy={energy}
              view={dialog.view}
              close={() => setDialog(undefined)}
              refresh={refresh}
              saved={(next) => {
                report.replace(next);
                if (!state || !matchesMonth(state, next)) generation.reload();
                setDialog(undefined);
                toast.success("日报已修订，月报已更新", {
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
