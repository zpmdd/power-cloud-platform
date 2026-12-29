import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { monthLabel } from "@/lib/power";

import { amount, type Unit } from "../metering/metering";
import type { Reconciliation } from "./grid-reconciliation";
import { assumeTransfer } from "./grid-reconciliation-trial";

type Props = { data: Reconciliation; unit: Unit };

function Transfer({ data, unit }: Props) {
  const [id, select] = useState("");
  const [text, setText] = useState("");
  const inputId = useId();
  const next = data.nextMonthLoss;
  const choices = data.days.flatMap((day) =>
    (day.tickets ?? []).filter((t) => (t.lostKwh ?? 0) > 0).map((t) => ({ ...t, date: day.date })),
  );
  if (!choices.length) return <p>当月没有已填正损失量的工单，暂不试算跨月分摊。</p>;
  if (!next) return <p>未取得同一次查询的次月登记汇总，暂不试算跨月分摊。</p>;
  const selected = choices.find((t) => t.id === id);
  const preview = assumeTransfer(data, id, text);
  const label = monthLabel(next.month);
  return (
    <section className="min-w-0 space-y-2 border-t pt-3">
      <h4 className="font-medium">将一笔工单损失分摊至{label}</h4>
      <p className="text-muted-foreground">按东八区报缺日归月，仅对有跨月依据的已填量试算。</p>
      <Select
        value={id}
        onValueChange={(value) => {
          select(value);
          setText("");
        }}
      >
        <SelectTrigger aria-label="选择分摊工单" className="w-full max-w-lg">
          <SelectValue placeholder="选择已填损失量的工单" />
        </SelectTrigger>
        <SelectContent className="max-w-[calc(100vw-1.5rem)] wrap-anywhere">
          {choices.map((ticket) => (
            <SelectItem value={ticket.id} key={ticket.id}>
              {ticket.date} · {ticket.id} · V{ticket.version} · {amount(ticket.lostKwh, unit)} {unit}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {selected && (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <Label htmlFor={inputId}>假设分至次月的电量（kWh）</Label>
            <span className="text-muted-foreground text-(length:--work-label)" id={`${inputId}-range`}>
              0 至 {amount(selected.lostKwh, "kWh")}，整数
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={inputId}
              inputMode="numeric"
              className="max-w-52"
              value={text}
              autoComplete="off"
              onChange={(event) => setText(event.currentTarget.value)}
              aria-invalid={!!preview?.error}
              aria-describedby={`${inputId}-range`}
            />
            <Button variant="ghost" size="sm" disabled={!text} onClick={() => setText("")}>
              清空分摊
            </Button>
          </div>
          <div aria-live="polite">
            {preview?.error && <p className="text-destructive">{preview.error}</p>}
            {preview && !("error" in preview) && (
              <>
                <p>
                  该单当月保留 {amount(preview.retained, unit)} {unit}，次月转入 {amount(preview.shifted, unit)} {unit}
                  。
                </p>
                <dl className="grid gap-2 @xl:grid-cols-2">
                  <div className="bg-muted/50 rounded-md p-3">
                    <dt>
                      当月已填 {data.knownCount}/{data.ticketCount} 单
                    </dt>
                    <dd>
                      {amount(data.ticketLoss, unit)} → {amount(preview.current, unit)} {unit}
                    </dd>
                  </div>
                  <div className="bg-muted/50 rounded-md p-3">
                    <dt>
                      {label}已填 {next.known}/{next.total} 单
                    </dt>
                    <dd>
                      {preview.following === null
                        ? "没有已填基数，仅列本次转入量"
                        : `${amount(next.reportedKwh, unit)} → ${amount(preview.following, unit)} ${unit}`}
                    </dd>
                  </div>
                </dl>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function LossTrial({ data, unit }: Props) {
  const pair = data.pairedLoss;
  return (
    <details className="border-t px-4 py-3 text-sm leading-6 @xl:px-5">
      <summary className="cursor-pointer font-medium text-(--series-primary)">工单试算 · 同日报损与跨月分摊</summary>
      <div className="mt-3 min-w-0 space-y-3 [overflow-wrap:anywhere] tabular-nums">
        <p className="text-muted-foreground leading-5 text-(length:--work-note)">
          两项独立试算，不改登记，不计入月报或导出。
        </p>
        {pair && data.lossDelta !== null ? (
          <div className="space-y-2">
            <p>
              只比较日报和全部工单都填了损失量的 {data.paired} 天。按日报计算与按工单计算相差{" "}
              {amount(Math.abs(data.lossDelta), unit)} {unit}。
            </p>
            <dl className="grid gap-2 @xl:grid-cols-2">
              <div className="bg-muted/50 rounded-md p-3">
                <dt>取可比日的日报损失</dt>
                <dd className="font-semibold">
                  {amount(pair.daily, unit)} {unit}
                </dd>
              </div>
              <div className="bg-muted/50 rounded-md p-3">
                <dt>取可比日的工单损失</dt>
                <dd className="font-semibold">
                  {amount(pair.tickets, unit)} {unit}
                </dd>
              </div>
            </dl>
          </div>
        ) : (
          <p>没有同一日两侧均填全损失量的记录，暂不比差额。</p>
        )}
        <Transfer data={data} unit={unit} />
      </div>
    </details>
  );
}
