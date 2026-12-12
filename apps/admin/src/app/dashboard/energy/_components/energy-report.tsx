"use client";

import { useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Day, type Energy, number, signed } from "@/lib/power";

import { ExportButton, MonthSelect, PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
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
  const [dialog, setDialog] = useState<{ day: Day; view: DayView }>();
  const energy = report.data;
  const hasRecords = Boolean(energy?.days.length);
  function open(day: Day, view: DayView) {
    setDialog({ day, view });
  }
  function refresh() {
    setDialog(undefined);
    report.reload();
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
        <ExportButton disabled={!hasRecords} />
      </PageHeading>
      {!energy && <Pending {...report} />}
      {energy && !hasRecords && (
        <div className="panel">
          <Empty>
            该站本月暂无日报，无法核对月报。
            <Button variant="outline" onClick={() => update({ month: "2026-11" })}>
              查看 2026 年 11 月样例
            </Button>
          </Empty>
        </div>
      )}
      {energy && hasRecords && (
        <>
          {!daily && <EnergyOverview energy={energy} open={open} />}
          <DailyTable energy={energy} daily={daily} open={open} />
          {dialog && (
            <RevisionDialog
              day={dialog.day}
              energy={energy}
              view={dialog.view}
              close={() => setDialog(undefined)}
              refresh={refresh}
              saved={(next) => {
                report.replace(next);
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
