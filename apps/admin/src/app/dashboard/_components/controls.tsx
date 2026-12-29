"use client";

import { type ReactNode, useEffect, useState } from "react";

import { CalendarDays, ChevronLeft, ChevronRight, Download, FileDown, LoaderCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useOperation } from "@/hooks/use-resource";
import { download, isSnapshot, stationPath } from "@/lib/api";
import { downloadName } from "@/lib/download-name";
import { monthLabel } from "@/lib/power";

import { useStation } from "./scope";
import { ViewHint } from "./view-hint";
import { useBusinessView } from "./workspace/business-view";
import { useMenuApplication } from "./workspace/menu-application";
import { pageHeadingTitle } from "./workspace/navigation";
import { useWorkspacePath } from "./workspace/workspace";

export function PageHeading({
  title,
  detail,
  children,
  reload,
}: {
  title: string;
  detail: ReactNode;
  children?: ReactNode;
  reload?: () => void;
}) {
  const view = useBusinessView();
  const path = useWorkspacePath();
  const menu = useMenuApplication();
  return (
    <div className="work-heading">
      <div className="work-heading-info">
        <h1>{pageHeadingTitle(title, view, path, menu?.available)}</h1>
        {detail != null && typeof detail !== "boolean" && detail !== "" && <div>{detail}</div>}
      </div>
      <div className="work-heading-actions">
        {children}
        {reload && (
          <ViewHint text="刷新数据">
            <Button type="button" size="icon-sm" variant="outline" aria-label="刷新数据" onClick={reload}>
              <RefreshCw aria-hidden />
            </Button>
          </ViewHint>
        )}
      </div>
    </div>
  );
}

export function MonthSelect() {
  const { month, update } = useStation();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(Number(month.slice(0, 4)));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(Number(month.slice(0, 4)));
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" aria-label={`选择月份，当前${month}`}>
          <CalendarDays className="text-muted-foreground" />
          {monthLabel(month)}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 max-w-[calc(100vw-24px)] gap-3 p-3" aria-label="报表月份">
        <div className="flex items-center justify-between text-sm font-semibold">
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={year <= 1000}
            onClick={() => setYear(year - 1)}
            aria-label="上一年"
          >
            <ChevronLeft />
          </Button>
          {year} 年
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={year >= 9999}
            onClick={() => setYear(year + 1)}
            aria-label="下一年"
          >
            <ChevronRight />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {Array.from({ length: 12 }, (_, i) => {
            const value = `${year}-${String(i + 1).padStart(2, "0")}`;
            return (
              <Button
                key={value}
                variant={value === month ? "default" : "ghost"}
                aria-pressed={value === month}
                onClick={() => {
                  update({ month: value });
                  setOpen(false);
                }}
              >
                {i + 1} 月
              </Button>
            );
          })}
        </div>
        <p className="text-muted-foreground border-t pt-2 text-xs">样例月份为 2026 年 10 至 12 月</p>
      </PopoverContent>
    </Popover>
  );
}

export function FileButton({
  path,
  filename,
  attachment = false,
  disabled = false,
  isExpired,
}: {
  path: string;
  filename: string;
  attachment?: boolean;
  disabled?: boolean;
  isExpired?: (failure: ReturnType<typeof useOperation>["failure"]) => boolean;
}) {
  const { role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  useEffect(() => {
    if (failure) toast.error(failure.message);
  }, [failure]);
  const Icon = attachment ? FileDown : Download;
  const displayName = downloadName(filename, attachment);
  const expired = isExpired?.(failure) ?? false;
  return (
    <Button
      disabled={busy || disabled || expired}
      variant={attachment ? "outline" : "default"}
      title={expired ? failure?.message : displayName}
      onClick={() => {
        if (expired) return;
        void execute(
          (signal) => download(role, path, signal, filename, attachment),
          () => toast.success(`已请求下载 ${displayName}`),
        );
      }}
    >
      {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Icon />}
      {attachment ? "下载附件" : "导出 CSV"}
      {expired && "（请先刷新）"}
    </Button>
  );
}

export function ExportButton({ disabled, site, snapshot }: { disabled?: boolean; site?: string; snapshot?: string }) {
  const { station, month } = useStation();
  const id = site ?? station.id;
  const ready = isSnapshot(snapshot);
  return (
    <FileButton
      key={`${id}:${month}:${snapshot ?? ""}`}
      path={stationPath(id, `export?month=${month}${ready ? `&snapshot=${snapshot}` : ""}`)}
      filename={`${id}-${month}.csv`}
      disabled={!ready || disabled}
    />
  );
}
