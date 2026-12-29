import { Download, LoaderCircle, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, download } from "@/lib/api";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";

export type Period = { mode: "all" | "month" } | { mode: "range"; startDate: string; endDate: string };

type DateKind = "报缺" | "发现";

function validDay(value: string) {
  const day = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(day) && !value.startsWith("0000") && new Date(day).toISOString().slice(0, 10) === value;
}

export function rangeError(kind: DateKind, start: string, end: string) {
  if (kind === "报缺" && !start && !end) return "请选择开始或结束日期，含起止日。";
  if ((start && !validDay(start)) || (end && !validDay(end))) return `请填写有效的${kind}日期。`;
  return start && end && start > end ? `${kind}开始日期不能晚于结束日期。` : "";
}

type RangeProps = {
  start: string;
  end: string;
  change: (start: string, end: string) => void;
  error: string;
};

export function DateFields({ kind, start, end, change, error }: RangeProps & { kind: DateKind }) {
  const discovery = kind === "发现";
  const helpId = discovery ? "defect-discovery-help" : "defect-period-help";
  const invalid = Boolean(error && (start || end));
  const discoveryHint = start || end ? "东八区 · 不含发现时间未知的工单" : "东八区";
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Input
          type="date"
          className="w-40 max-w-full min-w-0"
          aria-label={`${kind}开始日期`}
          aria-describedby={helpId}
          aria-invalid={Boolean(error && start)}
          max={end || "9999-12-31"}
          value={start}
          onChange={(event) => change(event.target.value, end)}
        />
        <span className="text-muted-foreground">至</span>
        <Input
          type="date"
          className="w-40 max-w-full min-w-0"
          aria-label={`${kind}结束日期`}
          aria-describedby={helpId}
          aria-invalid={Boolean(error && end)}
          min={start}
          max="9999-12-31"
          value={end}
          onChange={(event) => change(start, event.target.value)}
        />
        {discovery && (start || end) && (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="清除发现日期"
            title="清除发现日期"
            onClick={() => change("", "")}
          >
            <X />
          </Button>
        )}
      </div>
      <span
        id={helpId}
        className={invalid ? "text-destructive text-sm" : "text-muted-foreground text-[length:var(--work-note)]"}
        role={invalid ? "alert" : undefined}
      >
        {error || (discovery ? discoveryHint : "含起止日，可只填一端")}
      </span>
    </>
  );
}

export function DiscoveryDates(props: RangeProps) {
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-2 text-[0.8125rem]">
      <legend className="sr-only">发现日期筛选</legend>
      <strong className="text-muted-foreground text-right font-medium">发现日期</strong>
      <DateFields kind="发现" {...props} />
    </fieldset>
  );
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
        <DateFields
          kind="报缺"
          start={value.startDate}
          end={value.endDate}
          error={error}
          change={(startDate, endDate) => change({ mode: "range", startDate, endDate })}
        />
      )}
    </fieldset>
  );
}

export function StatisticsExport({
  path,
  stationId,
  empty,
  reload,
}: {
  path: string | null;
  stationId: string;
  empty: boolean;
  reload: () => void;
}) {
  const { role } = useStation();
  const { busy, failure, execute } = useOperation();
  const filename = `电力云平台-${stationId}-defects-stats.csv`;

  function save() {
    if (!path || failure) return;
    void execute(
      async (signal) => {
        try {
          await download(role, path, signal, filename);
        } catch (error) {
          if (error instanceof ApiError && error.status === 404 && error.message === "资源不存在") {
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
        disabled={!path || busy || Boolean(failure)}
        title={empty ? "当前筛选无记录，仅导出表头" : "导出当前筛选的分组统计与缺陷明细"}
        onClick={save}
      >
        {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Download />}
        {empty ? "导出 CSV 表头" : "导出统计 CSV"}
      </Button>
      {failure?.conflict ? (
        <Failure failure={failure} onRefresh={reload} />
      ) : (
        failure && <Pending error={failure.message} reload={reload} />
      )}
    </>
  );
}
