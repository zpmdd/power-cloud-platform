import { useId } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { Empty } from "../../_components/state";
import { type Draft, draftFor, publicationFor, type Request, type Selection, sampleFor } from "./actions";
import { type Overview, validReading } from "./protocol";

export type Writer = { disabled: boolean; send: (request: Request, fromForm?: boolean) => void };

export function sourceName(name: string) {
  if (name === "meter-a") return "模拟电表 A";
  return name === "meter-b" ? "模拟电表 B" : name;
}
export function inboxName(id: string) {
  if (id === "local-ops") return "运行收件箱";
  return id === "local-review" ? "审核收件箱" : id;
}

export function Picker({
  label,
  value,
  options,
  change,
  disabled = false,
  empty,
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (value: string) => void;
  disabled?: boolean;
  empty?: string;
}) {
  const id = useId();
  const fallback = empty ? "none" : "";
  const title = options.find(([key]) => key === value)?.[1] ?? (value || empty);
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value ? `id:${value}` : fallback}
        onValueChange={(v) => change(v === "none" ? "" : v.slice(3))}
        disabled={disabled || !options.length}
      >
        <SelectTrigger id={id} title={title} className="w-full min-w-0">
          <SelectValue placeholder={options.length ? "请选择" : "暂无可选记录"}>{title}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" collisionPadding={8} className="max-w-[min(32rem,94vw)]">
          {empty && <SelectItem value="none">{empty}</SelectItem>}
          {options.map(([key, name]) => (
            <SelectItem key={key} textValue={name} value={`id:${key}`}>
              <span className="[overflow-wrap:anywhere] whitespace-normal">{name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function ReceiveForm({
  data,
  draft,
  change,
  writer,
}: {
  data: Overview;
  draft: Draft;
  change: (draft: Draft) => void;
  writer: Writer;
}) {
  const { disabled, send } = writer;
  const update = (fields: Partial<Draft>) => change({ ...draft, ...fields });
  const original = data.messages.find((m) => m.id === draft.correctsId);
  const locked = disabled || !!draft.correctsId;
  const day = data.days.find((d) => d.date === draft.date);
  const defects = data.defects.filter((d) => d.deviceId === draft.deviceId);
  const result = sampleFor(data, draft);
  const action = "body" in result && !validReading(result.body.kwh) ? "模拟拒收" : "接收样例";
  if (!data.days.length || !data.devices.length || !data.sources.length)
    return <Empty>采集需要本站已有的日报、设备和来源，请补齐业务记录后刷新。</Empty>;
  return (
    <form
      className="panel min-w-0 space-y-4 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && "body" in result) send({ kind: "messages", body: result.body }, true);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">
          {draft.correctsId ? `纠正拒收消息 · ${original?.messageNo ?? draft.correctsId}` : "接收虚构样例"}
        </h3>
        {draft.correctsId && (
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => change(draftFor(data))}>
            取消纠正
          </Button>
        )}
      </div>
      {draft.correctsId && <p>已锁定原关联。请核对当前日报，使用新消息号提交有效读数。</p>}
      <div className="grid min-w-0 gap-4 @lg:grid-cols-2 @4xl:grid-cols-3">
        <Picker
          label="采集来源"
          value={draft.source}
          options={data.sources.map((s) => [s, sourceName(s)])}
          disabled={locked}
          change={(source) => update({ source })}
        />
        <Picker
          label="关联设备"
          value={draft.deviceId}
          options={data.devices.map((d) => [d.id, `${d.name} · ${d.id}`])}
          disabled={locked}
          change={(deviceId) => update({ deviceId, defectId: null })}
        />
        <Picker
          label="关联日报 · 站点电量"
          value={draft.date}
          options={data.days.map((d) => [d.date, `${d.date} · ${d.kwh} kWh · V${d.version}`])}
          disabled={locked}
          change={(date) => update({ date, dailyVersion: data.days.find((d) => d.date === date)?.version ?? 0 })}
        />
        <Picker
          label="同设备缺陷（可选）"
          value={draft.defectId ?? ""}
          empty={defects.length ? "不关联" : "暂无同设备缺陷"}
          options={defects.map((d) => [d.id, d.id])}
          disabled={locked}
          change={(id) => update({ defectId: id || null })}
        />
        <Picker
          label="本站巡检工单（可选）"
          value={draft.taskId ?? ""}
          empty={data.tasks.length ? "不关联" : "暂无巡检工单"}
          options={data.tasks.map((t) => [t.id, t.id])}
          disabled={locked}
          change={(id) => update({ taskId: id || null })}
        />
      </div>
      {day && day.version !== draft.dailyVersion && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          报表从 V{draft.dailyVersion} 变更为 V{day.version}，请核对上方电量。
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={() => update({ dailyVersion: day.version })}
          >
            使用当前日报版本
          </Button>
        </div>
      )}
      <div className="grid gap-4 @2xl:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor="exchange-no">{draft.correctsId ? "新消息号" : "消息号"}</Label>
          <div className="flex gap-2">
            <Input
              id="exchange-no"
              autoComplete="off"
              disabled={disabled}
              value={draft.messageNo}
              placeholder="例如 demo-001"
              onChange={(e) => update({ messageNo: e.target.value })}
            />
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => update({ messageNo: `demo-${Date.now()}` })}
            >
              生成样例号
            </Button>
          </div>
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="exchange-kwh">设备读数（kWh）</Label>
          <div className="flex gap-2">
            <Input
              id="exchange-kwh"
              disabled={disabled}
              autoComplete="off"
              inputMode="decimal"
              placeholder="例如 72"
              value={draft.reading}
              onChange={(e) => update({ reading: e.target.value })}
            />
            {!draft.correctsId && (
              <Button type="button" variant="outline" disabled={disabled} onClick={() => update({ reading: "-1" })}>
                填入坏读数
              </Button>
            )}
          </div>
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        同一来源按消息号判重。有效读数为 0 至 1,000,000,000 的整数，坏读数将被拒收并触发告警。
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={disabled || "error" in result}>
          {draft.correctsId ? "提交纠正" : action}
        </Button>
        {"error" in result && (draft.reading || draft.messageNo) && (
          <span role="status" className="text-muted-foreground">
            {result.error}
          </span>
        )}
      </div>
    </form>
  );
}

export function ShareForm({
  data,
  selection,
  change,
  writer,
}: {
  data: Overview;
  selection: Selection;
  change: (value: Selection) => void;
  writer: Writer;
}) {
  const { source, subscriber, messageId } = selection;
  const { options, subscription, pair, sent } = publicationFor(data, selection);
  let hint = options.length ? "每条消息向同一订阅仅发布一次。" : "请先接收该来源的有效样例。";
  if (!subscription) hint = "请先订阅当前来源。";
  if (sent) hint = "已发布。重放只查询该次发布结果，不消耗重试次数。";
  const { disabled, send } = writer;
  const publish = (simulateFailure: boolean) =>
    pair && send({ kind: "publications", body: { ...pair, simulateFailure } });
  return (
    <div className="panel space-y-4 p-4">
      <h3 id="exchange-share" tabIndex={-1} className="font-medium">
        订阅与本地发布
      </h3>
      <div className="grid items-end gap-3 @lg:grid-cols-2 @3xl:grid-cols-[1fr_1fr_auto]">
        <Picker
          label="采集来源"
          value={source}
          options={data.sources.map((s) => [s, sourceName(s)])}
          disabled={disabled}
          change={(value) => change({ ...selection, source: value, messageId: "" })}
        />
        <Picker
          label="本地收件箱"
          value={subscriber}
          options={data.subscribers.map((s) => [s, inboxName(s)])}
          disabled={disabled}
          change={(value) => change({ ...selection, subscriber: value })}
        />
        <Button
          variant="outline"
          disabled={disabled || !data.sources.includes(source) || !data.subscribers.includes(subscriber)}
          onClick={() => send({ kind: "subscriptions", body: { source, subscriber } })}
        >
          {subscription ? "已订阅 · 重放订阅" : "订阅来源"}
        </Button>
      </div>
      <Picker
        label="同来源已接收消息"
        value={messageId}
        disabled={disabled}
        options={options.map((m) => [m.id, `${m.messageNo} · ${m.deviceId} · ${m.date} · ${m.kwh} kWh`])}
        change={(id) => change({ ...selection, messageId: id })}
      />
      <div className="flex flex-wrap items-center gap-2">
        {sent ? (
          <Button variant="outline" disabled={disabled} onClick={() => publish(sent.history[0].status === "failed")}>
            重放原发布
          </Button>
        ) : (
          <>
            <Button disabled={disabled || !pair} onClick={() => publish(false)}>
              发布到本地
            </Button>
            <Button variant="outline" disabled={disabled || !pair} onClick={() => publish(true)}>
              模拟投递失败
            </Button>
          </>
        )}
        <span className="text-muted-foreground text-xs">{hint}</span>
      </div>
    </div>
  );
}
