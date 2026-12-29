import { Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { useStation } from "../_components/scope";
import {
  amount,
  csvText,
  type Kind,
  type PlanRow,
  planTarget,
  rate,
  type Summary,
  type Target,
  types,
  type Unit,
} from "./metering";

export function EnergyColumn({ title }: { title: string }) {
  const unit = title.indexOf("（");
  if (unit < 0) return title;
  return (
    <>
      {title.slice(0, unit)}
      <span className="block text-xs font-normal">{title.slice(unit)}</span>
    </>
  );
}

export function Choice({
  label,
  value,
  options,
  change,
  disabled,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  change: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={change} disabled={disabled}>
      <SelectTrigger aria-label={label} title={options[value]} className="max-w-full min-w-0">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[calc(100vw-1rem)] wrap-anywhere">
        {Object.entries(options).map(([key, title]) => (
          <SelectItem key={key} value={key}>
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function CsvButton({
  name,
  headers,
  rows,
  label = "导出 CSV",
}: {
  name: string;
  headers: string[];
  rows: (string | number | null)[][];
  label?: string;
}) {
  const { station } = useStation();
  function save() {
    const filename = `电力云平台-${station.id}-${name}.csv`;
    try {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([csvText(station.id, headers, rows)], { type: "text/csv;charset=utf-8" }),
      );
      link.download = filename;
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      link.click();
      toast.success(`已请求下载 ${filename}`);
    } catch {
      toast.error("导出失败，请重试");
    }
  }
  return (
    <Button size="sm" variant="outline" disabled={!rows.length} onClick={save}>
      <Download />
      {label}
    </Button>
  );
}

export function PlanActions({
  row,
  open,
  showHistory = true,
}: {
  row: PlanRow;
  open: (target: Target) => void;
  showHistory?: boolean;
}) {
  const { role } = useStation();
  const exists = row.exportPlanVersion !== null;
  const verb = exists ? "修订" : "新增";
  const action = `${verb}上网计划`;
  return (
    <>
      {exists && showHistory && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${row.month} 上网计划记录`}
          onClick={() => open(planTarget(row, true))}
        >
          计划记录
        </Button>
      )}
      {role === "operator" && (
        <Button
          variant={showHistory ? "outline" : "ghost"}
          size="sm"
          aria-label={`${row.month} ${action}`}
          onClick={() => open(planTarget(row, false))}
        >
          {showHistory ? action : verb}
        </Button>
      )}
    </>
  );
}

export function Overview({ summary, kind, unit }: { summary: Summary; kind: Kind; unit: Unit }) {
  const metric = summary.metrics[kind];
  const planned = kind === "generation" || kind === "export";
  const items = planned
    ? [
        [types[kind], amount(metric.actualKwh, unit), unit],
        ["计划电量", amount(metric.planKwh, unit), unit],
        ["较计划偏差", amount(metric.deviationKwh, unit), unit],
        ["计划完成率", rate(metric.completionRate), ""],
      ]
    : [
        [types[kind], amount(metric.actualKwh, unit), unit],
        ["已报天数", String(metric.dayCount), "天"],
        ["未报天数", String(summary.calendarDays - metric.dayCount), "天"],
      ];
  return (
    <section className="panel overflow-hidden" aria-label={`${types[kind]}汇总`}>
      <dl data-energy-metrics="" className={planned ? "grid grid-cols-2 @4xl:grid-cols-4" : "grid grid-cols-3"}>
        {items.map(([title, value, suffix]) => (
          <div
            key={title}
            className={`min-w-0 space-y-2 p-4 not-last:border-r @xl:px-5 ${planned ? "@max-4xl:nth-[-n+2]:border-b @max-4xl:nth-[2]:border-r-0" : ""}`}
          >
            <dt className="text-muted-foreground text-[0.8125rem]">{title}</dt>
            <dd className="flex flex-wrap items-baseline gap-x-1.5">
              <strong
                className={`text-[clamp(1.125rem,2.1cqi,1.75rem)] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums ${title === types[kind] ? "text-(--series-primary)" : ""}`}
              >
                {value}
              </strong>
              {value !== "—" && <span className="text-muted-foreground text-xs">{suffix}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-4 py-2.5 text-xs tabular-nums @xl:px-5">
        {planned && (
          <span className="text-foreground font-medium">
            {types[kind]}已报 {metric.dayCount} / {summary.calendarDays} 天
          </span>
        )}
        <span>按已报天数合计，缺数显示为 —</span>
        {!planned && <span>该口径无计划</span>}
        {metric.planKwh === 0 && <span>计划为零，不计算完成率</span>}
      </div>
    </section>
  );
}
