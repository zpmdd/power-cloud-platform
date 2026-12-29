import { useState } from "react";

import { History } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type Station, timestamp } from "@/lib/power";

import { Empty, Pending } from "../_components/state";
import { ListTools, useTableRows } from "../organization/list-tools";
import { useStationBatch } from "../reports/owner-report";
import { Preview } from "../standards/preview";
import { dispatchSummary } from "./dispatch-counts";
import { ExecutionScope } from "./dispatch-value";
import { type RemovedPlan, readRemovedSite } from "./plan-data";

type Row = RemovedPlan & { stationName: string };

export function removedMatches(rows: Row[], query: string) {
  // 服务端 q 只查名称及工作计划，原号在所选电站的留存目录中匹配。
  const word = query.trim().toLowerCase();
  return rows.filter(({ id, name }) => id.toLowerCase().includes(word) || name.toLowerCase().includes(word));
}

export function RemovedRow({ plan, view }: { plan: Row; view: () => void }) {
  const { issued, note, detail, breakdown } = dispatchSummary(plan);
  const extra = note ?? detail;
  return (
    <tr>
      <td className="min-w-32 wrap-anywhere whitespace-normal">{plan.stationName}</td>
      <td className="min-w-44 wrap-anywhere whitespace-pre-wrap">
        <strong>{plan.name}</strong>
        <div className="text-muted-foreground text-xs">{plan.id}</div>
      </td>
      <td>
        V{plan.version} · 原{plan.enabled ? "启用" : "停用"}
        <div className="text-muted-foreground text-xs">{timestamp(plan.at)}</div>
      </td>
      <td className="min-w-40 wrap-anywhere whitespace-pre-wrap">{plan.reason}</td>
      <td className="max-w-56 text-right whitespace-normal tabular-nums" title={breakdown}>
        {issued} / {plan.executedCount}
        {extra && <span className="mt-1 block">{extra}</span>}
      </td>
      <td className="text-right">
        <Button
          className="text-primary"
          variant="ghost"
          size="sm"
          aria-label={`历史与影响 · ${plan.name} · ${plan.id}`}
          onClick={view}
        >
          历史与影响
        </Button>
      </td>
    </tr>
  );
}

function RemovedTable({ sites, query, reload }: { sites: Station[]; query: string; reload: () => void }) {
  const { rows, error } = useStationBatch(sites, readRemovedSite);
  if (!rows)
    return <Pending error={error?.replace(/未生成本次合计，请重试。$/, "留存目录未载入，请重试。")} reload={reload} />;
  const matches = removedMatches(rows.flat(), query);
  if (!matches.length) return <Empty>{query.trim() ? "未找到匹配的已移出方案" : "所选范围暂无已移出方案"}</Empty>;
  return <RemovedResults key={query.trim()} rows={matches} reload={reload} />;
}

function RemovedResults({ rows, reload }: { rows: Row[]; reload: () => void }) {
  const [opened, open] = useState<Row>();
  const table = useTableRows(rows, {});
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label="已移出巡检方案">
          <thead>
            <tr>
              <th>电站名称</th>
              <th>名称 / 原编号</th>
              <th>移出版本 / 时间</th>
              <th>移出原因</th>
              <th className="text-right">累计已派 / 已执行</th>
              <th className="text-right">查阅</th>
            </tr>
          </thead>
          <tbody>
            {table.visible.map((plan) => (
              <RemovedRow key={JSON.stringify([plan.stationId, plan.id])} plan={plan} view={() => open(plan)} />
            ))}
          </tbody>
        </table>
      </div>
      {table.pager}
      {opened && (
        <Preview target={{ ...opened, kind: "plan", history: true }} close={() => open(undefined)} onChanged={reload} />
      )}
    </>
  );
}

function RemovedDirectory({ sites }: { sites: Station[] }) {
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((value) => value + 1);
  return (
    <>
      <DialogHeader className="pr-6">
        <DialogTitle>已移出的巡检方案</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {sites.length === 1 ? sites[0].name : `所选范围共 ${sites.length} 个电站`} ·
          仅供查阅，保留原标准绑定和各版已派任务。
        </DialogDescription>
      </DialogHeader>
      <section className="min-w-0 rounded-lg border">
        <ListTools
          label="已移出方案"
          summary={
            <>
              已移出方案 <ExecutionScope />
            </>
          }
          filtering={!!query}
          reset={() => setQuery("")}
          refresh={reload}
        >
          <Input
            type="search"
            aria-label="原方案编号或名称"
            placeholder="原方案编号或名称"
            className="min-w-0 flex-1 basis-52"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </ListTools>
        <RemovedTable key={revision} sites={sites} query={query} reload={reload} />
      </section>
    </>
  );
}

export function RemovedPlans({ sites }: { sites: Station[] }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={!sites.length}>
          <History /> 已移出方案
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-5xl">
        <RemovedDirectory sites={sites} />
      </DialogContent>
    </Dialog>
  );
}
