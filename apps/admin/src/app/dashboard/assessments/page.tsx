"use client";

import { useState } from "react";

import { ArrowDownRight, ArrowUpRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, number, timestamp } from "@/lib/power";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { AssessmentDialog, type Selection } from "./assessment-dialog";
import { kinds, type Report, statuses, yuan } from "./assessments";

export default function Page() {
  const { station, role, month } = useStation();
  return <MonthReport key={[station.id, role, month].join("/")} />;
}

function MonthReport() {
  const { station, role, month } = useStation();
  const [filter, setFilter] = useState("all");
  const [selection, setSelection] = useState<Selection>();
  const query = new URLSearchParams({ month });
  if (filter !== "all") query.set("status", filter);
  const report = useResource<Report>(role, stationPath(station.id, `assessments?${query}`));
  const data = report.data;

  return (
    <div className="space-y-5">
      <PageHeading
        title="两个细则考核"
        detail={
          <>
            {station.name} · {data?.notice ?? "虚构样例，金额仅供核对，不参与结算"}
            {role === "manager" && " · 只读"}
          </>
        }
        reload={report.reload}
      >
        <MonthSelect />
        {role === "operator" && (
          <Button disabled={!data?.items.length} onClick={() => data && setSelection({ items: data.items })}>
            <Plus />
            登记奖惩
          </Button>
        )}
      </PageHeading>
      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="panel-title">奖惩记录</h2>
            {data && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {monthLabel(month)} · 共 {data.records.length} 条
              </span>
            )}
          </div>
          <Select value={filter} onValueChange={setFilter}>
            <SelectTrigger size="sm" aria-label="筛选处理状态">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部状态</SelectItem>
              {Object.entries(statuses).map(([value, name]) => (
                <SelectItem key={value} value={value}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {!data && <Pending {...report} />}
        {data && !data.records.length && (
          <Empty>
            {filter === "all" ? "该站本月暂无奖惩记录。" : "本月没有符合该状态的记录。"}
            {filter !== "all" && (
              <Button size="sm" variant="outline" onClick={() => setFilter("all")}>
                查看全部状态
              </Button>
            )}
          </Empty>
        )}
        {data && data.records.length > 0 && (
          <>
            <dl className="grid grid-cols-2 divide-x border-y">
              {(["reward", "penalty"] as const).map((kind) => {
                const reward = kind === "reward";
                const Arrow = reward ? ArrowUpRight : ArrowDownRight;
                const count = data.records.filter((row) => row.kind === kind).length;
                return (
                  <div key={kind} className="min-w-0 space-y-1.5 p-4 @xl:px-5">
                    <dt className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-[0.8125rem]">
                      <Arrow className={reward ? "size-4 text-(--series-secondary)" : "text-destructive size-4"} />
                      {kinds[kind]}合计 · {count} 条
                    </dt>
                    <dd className="text-[clamp(1rem,2.1cqi,1.5rem)] font-semibold [overflow-wrap:anywhere] tabular-nums">
                      {yuan(reward ? data.rewardFen : data.penaltyFen)}{" "}
                      <span className="text-muted-foreground text-xs font-normal">元</span>
                    </dd>
                  </div>
                );
              })}
            </dl>
            <div className="overflow-x-auto">
              <table className="data-table" aria-label="月度奖惩记录">
                <thead>
                  <tr>
                    <th>考核项</th>
                    <th className="hidden @lg:table-cell">奖惩</th>
                    <th className="hidden text-right @2xl:table-cell">考核值</th>
                    <th className="text-right">金额（元）</th>
                    <th className="hidden @lg:table-cell">处理状态</th>
                    <th className="hidden @5xl:table-cell">登记时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {data.records.map((row) => {
                    const review = role === "reviewer" && row.status === "pending";
                    return (
                      <tr key={row.id}>
                        <td className="font-medium">
                          {row.itemName}
                          <div className="text-muted-foreground mt-1 text-xs @lg:hidden">
                            {kinds[row.kind]} · {statuses[row.status]}
                          </div>
                        </td>
                        <td className="hidden @lg:table-cell">
                          <span className={row.kind === "reward" ? "text-(--series-secondary)" : "text-destructive"}>
                            {kinds[row.kind]}
                          </span>
                        </td>
                        <td className="hidden text-right @2xl:table-cell">
                          {number(row.value)} {row.unit}
                        </td>
                        <td className="text-right font-medium">{yuan(row.amountFen)}</td>
                        <td className="hidden @lg:table-cell">
                          <span
                            className={row.status === "pending" ? "text-(--series-primary)" : "text-muted-foreground"}
                          >
                            {statuses[row.status]}
                          </span>
                        </td>
                        <td className="text-muted-foreground hidden @5xl:table-cell">{timestamp(row.registeredAt)}</td>
                        <td className="text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-(--series-primary)"
                            aria-label={`${row.itemName} ${kinds[row.kind]} ${yuan(row.amountFen)} 元，${review ? "查看并处理" : "查看明细"}`}
                            onClick={() => setSelection({ id: row.id })}
                          >
                            {review ? "查看并处理" : "明细"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      {selection && (
        <AssessmentDialog
          selection={selection}
          close={() => setSelection(undefined)}
          refresh={() => {
            if ("items" in selection && filter === "confirmed") setFilter("pending");
            report.reload();
          }}
        />
      )}
    </div>
  );
}
