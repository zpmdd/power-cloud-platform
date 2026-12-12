import { ChevronDown, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { amount, dailyFields, flag, labels, type Reading, type Unit } from "./metering";
import { type Change, ChangeList } from "./reading-dialog";

type Source = { name: string; history: Change[] } | null;
type Detail = { day: Reading; sources: { generation: Source; independent: Source } };

function SourceHistory({
  source,
  name,
  version,
  unit,
}: {
  source: Source;
  name: string;
  version: number | null;
  unit: Unit;
}) {
  if (!source)
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed px-3 py-2.5 text-sm">{name} · 当日未报</p>
    );
  const count = source.history.length;
  return (
    <details className="group rounded-lg border" open={count > 0}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
        <span className="font-medium">{source.name}</span>
        <span className="text-xs font-medium text-(--series-primary)">V{version}</span>
        <span className="text-muted-foreground ml-auto text-xs">{count ? `${count} 条记录` : "暂无修订"}</span>
        <ChevronDown className="text-muted-foreground size-4 group-open:rotate-180" />
      </summary>
      <div className="border-t p-3">
        <ChangeList changes={source.history} unit={unit} />
      </div>
    </details>
  );
}

function DayValues({ detail, unit }: { detail: Detail; unit: Unit }) {
  const { day, sources } = detail;
  const rows = [
    ["发电量", amount(day.generationKwh, unit), sources.generation?.name],
    ...dailyFields.map((key) => [labels[key], amount(day[key], unit), sources.independent?.name]),
    [labels.limited, flag(day.limited), sources.independent?.name],
  ];
  return (
    <>
      <div className="overflow-x-auto rounded-lg border">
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
      </div>
      <section className="space-y-2">
        <h3 className="font-medium">来源与修订记录</h3>
        <SourceHistory source={sources.generation} name="发电日报" version={day.generationVersion} unit={unit} />
        <SourceHistory source={sources.independent} name="独立电量日报" version={day.version} unit={unit} />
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
  const { role, station } = useStation();
  const result = useResource<Detail>(role, stationPath(station.id, `metering/daily/${row.date}`));
  const detail = result.data;
  const changed =
    detail && (row.generationVersion !== detail.day.generationVersion || row.version !== detail.day.version);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] min-w-0 grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>生产日报详情</DialogTitle>
          <DialogDescription>
            {station.name} · {row.date} · {unit}。电量缺报显示为 —，实报零值保留。
          </DialogDescription>
        </DialogHeader>
        {changed && (
          <p role="status" className="bg-muted rounded-lg p-3 text-sm">
            本日数据已更新，详情展示最新版本。请刷新列表同步月报。
          </p>
        )}
        {detail ? <DayValues detail={detail} unit={unit} /> : <Pending {...result} />}
        <DialogFooter>
          {changed && (
            <Button variant="outline" onClick={refresh}>
              <RefreshCw />
              刷新列表
            </Button>
          )}
          <Button onClick={close}>关闭</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
