import { Download, LoaderCircle } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, download } from "@/lib/api";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";

export type Period = { mode: "all" | "month" } | { mode: "range"; startDate: string; endDate: string };

export function periodError(period: Period) {
  if (period.mode !== "range") return "";
  const { startDate, endDate } = period;
  if (!startDate && !endDate) return "请选择开始或结束日期，含起止日。";
  if ([startDate, endDate].some((date) => date && !/^\d{4}-\d{2}-\d{2}$/.test(date))) return "请填写有效的报缺日期。";
  return startDate && endDate && startDate > endDate ? "报缺开始日期不能晚于结束日期。" : "";
}

const periods = { all: "全部", month: "按月", range: "日期区间" } as const;

export function ReportDates({
  value,
  change,
  error,
}: {
  value: Period;
  change: (next: Period) => void;
  error: string;
}) {
  const invalid = Boolean(error && value.mode === "range" && (value.startDate || value.endDate));
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-2 text-[0.8125rem]">
      <legend className="sr-only">报缺日期筛选</legend>
      <span className="text-muted-foreground">报缺日期（东八区）</span>
      <div className="bg-muted flex gap-1 rounded-lg p-1">
        {(Object.keys(periods) as Period["mode"][]).map((mode) => (
          <Button
            key={mode}
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={mode === value.mode}
            className="aria-pressed:bg-background aria-pressed:shadow-sm"
            onClick={() => {
              if (mode !== value.mode) change(mode === "range" ? { mode, startDate: "", endDate: "" } : { mode });
            }}
          >
            {periods[mode]}
          </Button>
        ))}
      </div>
      {value.mode === "month" && <MonthSelect />}
      {value.mode === "range" && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            type="date"
            className="w-36"
            aria-label="报缺开始日期"
            aria-describedby="defect-period-help"
            aria-invalid={Boolean(error && value.startDate)}
            max={value.endDate || "9999-12-31"}
            value={value.startDate}
            onChange={(event) => change({ ...value, startDate: event.target.value })}
          />
          <span className="text-muted-foreground">至</span>
          <Input
            type="date"
            className="w-36"
            aria-label="报缺结束日期"
            aria-describedby="defect-period-help"
            aria-invalid={Boolean(error && value.endDate)}
            min={value.startDate}
            max="9999-12-31"
            value={value.endDate}
            onChange={(event) => change({ ...value, endDate: event.target.value })}
          />
          <span
            id="defect-period-help"
            className={invalid ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
            role={invalid ? "alert" : undefined}
          >
            {error || "含起止日，可只填一端。"}
          </span>
        </div>
      )}
    </fieldset>
  );
}

export function StatisticsExport({ path, empty }: { path: string | null; empty: boolean }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const filename = `${station.id}-defects-stats.csv`;

  function save() {
    if (!path) return;
    void execute(
      async (signal) => {
        try {
          await download(role, path, signal, filename);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404) {
            throw new ApiError("当前服务暂不支持缺陷统计导出。", error.status);
          }
          throw error;
        }
      },
      () => toast.success(`已请求下载 ${filename}`),
    );
  }

  return (
    <>
      <Button
        variant="outline"
        disabled={!path || busy}
        title={empty ? "当前筛选无记录，仅导出表头" : "导出当前筛选的分组统计与缺陷明细"}
        onClick={save}
      >
        {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Download />}
        {empty ? "导出 CSV 表头" : "导出统计 CSV"}
      </Button>
      <Failure failure={failure} />
    </>
  );
}
