"use client";

import { useState } from "react";

import { Download, LoaderCircle, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOperation, useResource } from "@/hooks/use-resource";
import type { Role } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Failure, Pending } from "../../_components/state";
import { Choice, optionsFor } from "../../defects/fields";
import { states } from "../_imagery/records";
import { Cases, Statistics } from "./details";
import {
  defectStates,
  type Filters,
  fetchArchive,
  findings,
  monthError,
  type Report,
  surveyPath,
  validReport,
} from "./report";

export function surveyOptions(data: Report | undefined, filters: Filters) {
  // 数量来自当前结果，选定本栏后无法据此预判换选其他项的单数。
  const count = (selected: string | undefined, n: number) => (selected ? "" : `（${n} 单）`);
  const tasks = data?.tasks.map((t) => ({ id: t.id, name: `${t.code} · ${t.name}${count(filters.taskId, t.count)}` }));
  const devices = data?.devices.map((d) => ({
    id: d.id,
    name: `${d.name} · ${d.id}${count(filters.deviceId, d.count)}`,
  }));
  return { tasks, devices };
}

function Search({ data, filters, change }: { data?: Report; filters: Filters; change: (next: Filters) => void }) {
  const update = (key: keyof Filters, value: string) => change({ ...filters, [key]: value });
  const { tasks, devices } = surveyOptions(data, filters);
  function select(key: keyof Filters, label: string, options?: { id: string; name: string }[]) {
    const value = filters[key] ?? "";
    return (
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{label}</p>
        <Choice
          label={label}
          value={value}
          disabled={!options?.length && !value}
          options={options ?? (value ? [{ id: value, name: value }] : [])}
          onChange={(v) => update(key, v)}
        />
      </div>
    );
  }
  return (
    <section aria-label="航巡报告筛选" className="panel @container min-w-0 space-y-3 p-4 text-sm">
      <div className="grid min-w-0 gap-3 @sm:grid-cols-2 @3xl:grid-cols-4">
        {select("taskId", "已完成任务", tasks)}
        {select("deviceId", "设备", devices)}
        {(["startMonth", "endMonth"] as const).map((key) => (
          <label key={key} htmlFor={`survey-${key}`} className="min-w-0 space-y-1 font-medium">
            <span>首批{key === "startMonth" ? "起" : "止"}月</span>
            <Input
              id={`survey-${key}`}
              type="month"
              min="1000-01"
              max="9999-12"
              value={filters[key] ?? ""}
              onChange={(e) => update(key, e.target.value)}
            />
          </label>
        ))}
        {select("status", "影像状态", optionsFor(states))}
        {select("finding", "最近复检意见", optionsFor(findings))}
        {select("defectStatus", "工单状态", optionsFor(defectStates))}
        <Button
          variant="outline"
          className="self-end"
          disabled={!Object.values(filters).some(Boolean)}
          onClick={() => change({})}
        >
          <RotateCcw />
          清空筛选
        </Button>
      </div>
      {filters.caseId && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="[overflow-wrap:anywhere]">仅看影像单 {filters.caseId}</span>
          <Button size="sm" variant="outline" onClick={() => update("caseId", "")}>
            移除单号
          </Button>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        筛选后自动查询。首批或复检批关联所选任务均会命中，跨任务的同一单只统计一次。月份按东八区首批登记时间计算。
      </p>
      {data?.tasks
        .filter((t) => t.id === filters.taskId)
        .map((t) => (
          <div key={t.id} className="bg-muted/50 space-y-1 rounded-md p-3 text-xs [overflow-wrap:anywhere]">
            <p className="font-medium">
              {t.code} · {t.name} · V{t.version} · 关联 {t.count} 单
            </p>
            <p>完成说明　{t.note}</p>
            <p>处置意见　{t.reviewNote ?? "尚未登记"}</p>
          </div>
        ))}
    </section>
  );
}

function save({ blob, name }: Awaited<ReturnType<typeof fetchArchive>>) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  link.click();
}

export function Archive({
  data,
  role,
  sid,
  filters,
  reload,
}: {
  data: Report;
  role: Role;
  sid: string;
  filters: Filters;
  reload: () => void;
}) {
  const { execute, busy, failure } = useOperation({ readOnly: true });
  return (
    <section aria-label="离线报告" className="panel min-w-0 space-y-2 p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h2 className="panel-title">离线报告 · {data.summary.total} 单</h2>
          <p className="text-muted-foreground text-xs select-all">快照 {data.snapshot}</p>
        </div>
        <Button
          disabled={!!data.exportBlocked || busy || !!failure}
          onClick={() => execute((signal) => fetchArchive(role, sid, filters, data, signal), save)}
        >
          {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Download />}
          {busy ? "正在核验…" : "下载报告 ZIP"}
        </Button>
      </div>
      {data.exportBlocked && (
        <p role="status" className="font-medium">
          {data.exportBlocked}
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        每次最多 8
        单，均需两批原图。包内含报告、明细、原图及校验清单，保留当前复核状态。可在明细中选择“仅看此单”缩小范围。
      </p>
      <Failure failure={failure} />
      {failure && (
        <Button variant="outline" size="sm" onClick={reload}>
          保留筛选，重新查询
        </Button>
      )}
    </section>
  );
}

function emptyReason(data: Report) {
  if (!data.tasks.length) return "本站暂无已完成任务，请先在航巡演练中登记完成回执。";
  if (!data.devices.length) return "本站暂无设备。";
  if (Object.keys(data.filters).length) return "当前条件没有匹配的影像单，请调整或清空筛选。";
  return "本站尚未登记影像，请在影像判读中核对首批登记。";
}

function Board({ sid, role, name, onChoose }: { sid: string; role: Role; name: string; onChoose?: () => void }) {
  const [filters, setFilters] = useState<Filters>({});
  function change(next: Filters) {
    onChoose?.();
    setFilters(next);
  }
  const invalid = monthError(filters);
  const result = useResource<Report>(role, invalid ? null : surveyPath(sid, filters));
  const data = result.data && validReport(result.data, sid, filters) ? result.data : undefined;
  return (
    <div className="min-w-0 space-y-4">
      <PageHeading
        title="航巡报告"
        detail={`${name} · 虚构演练 · 只读查阅与导出`}
        reload={invalid ? undefined : result.reload}
      />
      <p className="bg-muted/50 text-muted-foreground rounded-lg border p-3 text-xs">
        {data?.notice ?? "仅限本机虚构演练。人工登记与判读不代表实际覆盖率、测温或设备安全状态。"}
      </p>
      <Search data={data} filters={filters} change={change} />
      {invalid && (
        <p role="alert" className="text-destructive text-sm">
          {invalid}
        </p>
      )}
      {!invalid && !data && (
        <Pending
          reload={result.reload}
          error={
            result.error ??
            (result.data !== undefined ? "报告与本站、筛选或处理记录不符，已停止显示和下载。请重新查询。" : undefined)
          }
        />
      )}
      {data && (
        <>
          <Archive key={data.snapshot} data={data} sid={sid} role={role} filters={filters} reload={result.reload} />
          <Statistics data={data} />
          {data.items.length ? (
            <Cases data={data} only={(id) => change({ ...filters, caseId: id })} />
          ) : (
            <Empty>{emptyReason(data)}</Empty>
          )}
        </>
      )}
    </div>
  );
}

export function SurveyReport({ onChoose }: { onChoose?: () => void }) {
  const { station, role, username, actorId } = useStation();
  return (
    <Board
      key={JSON.stringify([station.id, role, username, actorId])}
      onChoose={onChoose}
      sid={station.id}
      role={role}
      name={station.name}
    />
  );
}
