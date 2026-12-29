"use client";

import { Fragment, type ReactNode, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import type { Station } from "@/lib/power";

import { Choice } from "../metering/controls";
import { readProfile } from "../reports/owner-data";
import { useStationBatch } from "../reports/owner-report";
import { type ReportSelection, reportSites, selectReportOwner } from "./report-selection";
import { useStation } from "./scope";
import { Empty, Pending } from "./state";

type ReportProps = { children: (scope: { station: Station; owner: string }) => ReactNode };
const ownerPrefix = "owner:";

// 统计单独选站，不改动工作台站点，也不保留上个站点的明细、勾选和下载入口。
export function ReportStation({ children }: ReportProps) {
  const { station, stations, role, actorId } = useStation();
  const [revision, retry] = useState(0);
  const sites = useMemo(() => [...new Map(stations.map((s) => [s.id, s])).values()], [stations]);
  if (!sites.some((s) => s.id === station.id)) return <Empty>当前无可统计的授权电站</Empty>;
  return (
    <StationPicker
      key={JSON.stringify([role, actorId, station.id, sites, revision])}
      sites={sites}
      initial={station.id}
      reload={() => retry((n) => n + 1)}
    >
      {children}
    </StationPicker>
  );
}

function StationPicker({
  sites,
  initial,
  reload,
  children,
}: ReportProps & { sites: Station[]; initial: string; reload: () => void }) {
  const { rows, error } = useStationBatch(sites, readProfile);
  const [selection, select] = useState<ReportSelection>({ owner: null, stationId: initial });
  if (!rows) return <Pending error={error} reload={reload} />;
  const available = reportSites(rows, selection.owner);
  const current = available.find((s) => s.id === selection.stationId);
  const reset = () => select({ owner: null, stationId: initial });

  return (
    <>
      <fieldset
        aria-label={rows.length === 1 && current ? `统计范围 · ${current.name}` : "统计范围"}
        className="flex min-w-0 flex-wrap items-center gap-2 text-sm"
      >
        {rows.length > 1 && (
          <>
            <Choice
              label="统计业主"
              value={selection.owner === null ? "all" : ownerPrefix + selection.owner}
              options={{ all: "全部业主", ...Object.fromEntries(rows.map((s) => [ownerPrefix + s.owner, s.owner])) }}
              change={(value) =>
                select(selectReportOwner(rows, selection, value === "all" ? null : value.slice(ownerPrefix.length)))
              }
            />
            <Choice
              label="统计电站"
              value={current?.id ?? ""}
              options={Object.fromEntries(available.map((s) => [s.id, s.name]))}
              change={(stationId) => select({ ...selection, stationId })}
            />
            {(selection.owner !== null || selection.stationId !== initial) && (
              <Button variant="ghost" size="sm" onClick={reset}>
                恢复工作台电站
              </Button>
            )}
          </>
        )}
        {current && (
          <span className="text-muted-foreground min-w-0 wrap-anywhere text-(length:--work-body)" role="status">
            {selection.owner === null && `${current.owner} · `}
            只读统计{current.id !== initial && "，工作台电站未变"}
          </span>
        )}
      </fieldset>
      {current ? (
        <Fragment key={current.id}>{children({ station: current, owner: current.owner })}</Fragment>
      ) : (
        <Empty>所选范围无可统计的电站</Empty>
      )}
    </>
  );
}
