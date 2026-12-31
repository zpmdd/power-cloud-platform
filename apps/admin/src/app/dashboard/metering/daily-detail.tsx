import { useRef } from "react";

import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { DailyValues, detailText, lossKeys, lossLabels } from "./daily-details";
import { DailyHistoryButton } from "./daily-history";
import type { DailyTimes } from "./daily-times";
import { amount, dailyFields, flag, labels, type Reading, type Unit } from "./metering";
import { type Change, ChangeList } from "./reading-dialog";

type Source = { name: string; history: Change[] } | null;
type Detail = { day: Reading; times?: DailyTimes; sources: { generation: Source; independent: Source } };

function SourceHistory({
  source,
  name,
  version,
  unit,
  independent = false,
}: {
  source: Source;
  name: string;
  version: number | null;
  unit: Unit;
  independent?: boolean;
}) {
  if (!source)
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-2.5 text-sm">
        {name} · {independent ? "暂无有效日值" : "当日未报"}
      </p>
    );
  const count = source.history.length;
  return (
    <details className="group rounded-lg border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
        <span className="font-medium">{source.name}</span>
        <span className="text-xs font-medium text-(--series-primary)">V{version}</span>
        <span className="text-muted-foreground ml-auto text-xs">{count ? `${count} 条记录` : "暂无修订"}</span>
        <ChevronDown className="text-muted-foreground size-4 group-open:rotate-180" />
      </summary>
      <div className="border-t p-3">
        <ChangeList changes={source.history} unit={unit} independent={independent} />
      </div>
    </details>
  );
}

function DayValues({ detail, unit }: { detail: Detail; unit: Unit }) {
  const { day, sources } = detail;
  const rows = [
    ["发电量", amount(day.generationKwh, unit), sources.generation?.name],
    ...dailyFields.map((key) => [labels[key], amount(day[key], unit), sources.independent?.name]),
    ...lossKeys.map((key) => [lossLabels[key], detailText(day.details, key, unit), sources.independent?.name]),
    [labels.limited, flag(day.limited), sources.independent?.name],
  ];
  return (
    <>
      <details className="overflow-x-auto rounded-lg border">
        <summary className="cursor-pointer px-3 py-2 text-sm">
          当日电量及来源<span className="inline-block whitespace-nowrap">（{unit}）</span>
        </summary>
        <p className="px-3 pb-2 text-sm">调度限负荷与设备故障损失单列，不计入原读数。</p>
        <table className="data-table" aria-label="当日电量及来源">
          <thead>
            <tr>
              <th>指标</th>
              <th className="text-right">当日读数（{unit}）</th>
              <th>数据来源</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, value, source]) => (
              <tr key={label}>
                <td>{label}</td>
                <td className="text-right font-medium">{value}</td>
                <td className="text-muted-foreground">{source ?? "未报"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <section className="space-y-2">
        <h3 className="font-medium">来源与修订记录</h3>
        <SourceHistory source={sources.generation} name="发电日报" version={day.generationVersion} unit={unit} />
        <SourceHistory independent source={sources.independent} name="独立电量日报" version={day.version} unit={unit} />
      </section>
    </>
  );
}

export function DailyDetail({
  row,
  unit,
  close,
  refresh,
}: {
  row: Reading;
  unit: Unit;
  close: () => void;
  refresh: () => void;
}) {
  const { role, station, stations } = useStation();
  const heading = useRef<HTMLHeadingElement>(null);
  const result = useResource<(Partial<Detail> & { stationId: string }) | null>(
    role,
    stationPath(station.id, `metering/daily/${row.date}`),
  );
  const data = result.data;
  const detail =
    data?.stationId === station.id && data.day?.date === row.date && data.sources
      ? { day: data.day, sources: data.sources, times: data.times }
      : undefined;
  const mismatch = data !== undefined && !detail;
  const changed =
    !!detail && (row.generationVersion !== detail.day.generationVersion || row.version !== detail.day.version);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-4xl"
        onOpenAutoFocus={(event) => {
          if (!heading.current) return;
          event.preventDefault();
          heading.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            生产日报详情
          </DialogTitle>
        </DialogHeader>
        <div className="-mx-1 min-h-0 space-y-3 overflow-y-auto overscroll-contain px-1">
          {changed && (
            <p role="status" className="bg-muted rounded-lg p-3 text-sm">
              本日数据已更新，详情展示最新版本。请刷新列表。
            </p>
          )}
          {detail ? (
            <>
              <DailyValues
                day={detail.day}
                times={detail.times}
                stationName={stationOptions(stations).label(station)}
                unit={unit}
              />
              <DayValues detail={detail} unit={unit} />
            </>
          ) : (
            <Pending reload={result.reload} error={mismatch ? "返回的电站或日期与所选日报不符。" : result.error} />
          )}
        </div>
        <DialogFooter>
          <DailyHistoryButton startDate={row.date} endDate={row.date} unit={unit} />
          {changed && (
            <Button variant="outline" onClick={refresh}>
              刷新列表
            </Button>
          )}
          <Button onClick={close}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
