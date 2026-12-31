import { useId } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { Empty } from "../../_components/state";
import {
  type Draft,
  draftFor,
  type EnergyDraft,
  publicationFor,
  type Request,
  type Selection,
  sampleFor,
  timePreset,
} from "./actions";
import {
  type BusinessSample,
  categories,
  findCandidate,
  type Kind,
  type Message,
  type Overview,
  validReading,
} from "./protocol";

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
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value ? `id:${value}` : fallback}
        onValueChange={(v) => change(v === "none" ? "" : v.slice(3))}
        disabled={disabled || !options.length}
      >
        <SelectTrigger
          id={id}
          title={title}
          className="min-h-[36px] w-full min-w-0 py-[3px] text-left wrap-anywhere whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue placeholder={options.length ? "请选择" : "暂无可选记录"}>{title}</SelectValue>
        </SelectTrigger>
        <SelectContent
          position="popper"
          collisionPadding={8}
          className="max-w-[min(max(32rem,var(--radix-select-trigger-width)),calc(100vw-1rem))]"
        >
          {empty && <SelectItem value="none">{empty}</SelectItem>}
          {options.map(([key, name]) => (
            <SelectItem key={key} textValue={name} value={`id:${key}`} className="*:last:min-w-0">
              <span className="[overflow-wrap:anywhere] whitespace-normal">{name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type Fields<T> = { data: Overview; draft: T; change: (draft: T) => void; disabled: boolean; locked: boolean };

function EnergyFields({ data, draft, change, disabled, locked }: Fields<EnergyDraft>) {
  const update = (fields: Partial<EnergyDraft>) => change({ ...draft, ...fields });
  const day = data.days.find((d) => d.date === draft.date);
  const defects = data.defects.filter((d) => d.deviceId === draft.deviceId);
  const missingTask = draft.taskId !== null && !data.tasks.some((t) => t.id === draft.taskId);
  const emptyTask = data.tasks.length ? "不关联" : "暂无巡检工单";
  if (!data.days.length || !data.devices.length) return <Empty>电量采集需本站日报和设备记录。</Empty>;
  return (
    <>
      <div className="grid min-w-0 items-end gap-3 @min-[580px]:grid-cols-2 @min-[920px]:grid-cols-3">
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
          value={missingTask ? "" : (draft.taskId ?? "")}
          empty={missingTask ? undefined : emptyTask}
          options={data.tasks.map((t) => [t.id, t.id])}
          disabled={locked}
          change={(id) => update({ taskId: id || null })}
        />
        <div className="min-w-0 space-y-1.5 @min-[920px]:col-span-2">
          <Label htmlFor="exchange-kwh">设备读数（kWh）</Label>
          <div className="flex flex-wrap gap-2 [&_input]:min-w-0 [&_input]:flex-[1_1_7rem]">
            <Input
              id="exchange-kwh"
              disabled={disabled}
              autoComplete="off"
              inputMode="decimal"
              placeholder="0 至 10 亿的整数"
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
      {missingTask && (
        <div role="status" className="flex flex-wrap items-center gap-2">
          原巡检工单 {draft.taskId} 已不在本站可选范围。
          {!draft.correctsId && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={locked}
              onClick={() => update({ taskId: null })}
            >
              改为不关联
            </Button>
          )}
        </div>
      )}
      {day && day.version !== draft.dailyVersion && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          日报从 V{draft.dailyVersion} 变更为 V{day.version}，请核对上方电量。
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
    </>
  );
}

function RecordFields({ data, draft, change, disabled, locked }: Fields<BusinessSample>) {
  const rows = data.candidates?.filter((c) => c.kind === draft.kind) ?? [];
  const current = findCandidate(data, draft.kind, draft.recordId);
  const missingTask = draft.kind === "inspection" && draft.recordId && !current;
  const stale = current && current.recordVersion !== draft.recordVersion;
  const selectRecord = (id: string) => {
    const row = rows.find((c) => c.recordId === id);
    if (row) change({ ...draft, recordId: row.recordId, recordVersion: row.recordVersion, value: row.value });
  };
  if (!rows.length && !missingTask) return <Empty>本站暂无可关联的{categories[draft.kind]}。</Empty>;
  return (
    <>
      <Picker
        label={`关联${categories[draft.kind]}`}
        value={missingTask ? "" : draft.recordId}
        options={rows.map((c) => [c.recordId, `${c.recordId} · V${c.recordVersion} · ${c.value}`])}
        disabled={locked}
        change={selectRecord}
      />
      {missingTask && <p role="status">原巡检工单 {draft.recordId} 已不在本站可选范围。</p>}
      {current && (
        <div className="bg-muted/50 grid gap-2 rounded-lg p-3 @lg:grid-cols-2">
          <p>
            当前业务原值 · V{current.recordVersion}
            <span className="block font-mono">{current.value}</span>
          </p>
          <p>
            本次推送值 · V{draft.recordVersion}
            <span className="block font-mono">{draft.value}</span>
          </p>
        </div>
      )}
      {stale && (
        <p role="alert" className="text-destructive">
          业务记录已更新，请核对原值并使用当前版本。
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || !current}
          onClick={() => selectRecord(draft.recordId)}
        >
          使用当前版本原值
        </Button>
        {!draft.correctsId && (
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !current || !!stale}
            onClick={() => change({ ...draft, value: "demo-mismatch" })}
          >
            填入不匹配样例
          </Button>
        )}
      </div>
    </>
  );
}

function Occurrence({
  data,
  value = "",
  change,
  disabled,
}: {
  data: Overview;
  value?: string;
  change: (value: string) => void;
  disabled: boolean;
}) {
  if (!data.serverTime) return null;
  return (
    <div className="space-y-2">
      <Label htmlFor="exchange-time">发生时间（东八区）</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          type="datetime-local"
          id="exchange-time"
          step={1}
          className="w-full min-w-0 @xl:w-auto"
          value={value.slice(0, 19)}
          max={data.serverTime.slice(0, 19)}
          disabled={disabled}
          onChange={(e) => {
            const stamp = e.target.value;
            change(stamp ? `${stamp}${stamp.length === 16 ? ":00" : ""}+08:00` : "");
          }}
        />
        <Button type="button" variant="outline" disabled={disabled} onClick={() => change(timePreset(data, false))}>
          及时样例
        </Button>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => change(timePreset(data, true))}>
          延迟样例
        </Button>
      </div>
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
  change: (draft: Draft, replace?: "draft" | "number") => void;
  writer: Writer;
}) {
  const { disabled, send } = writer;
  const original = data.messages.find((m) => m.id === draft.correctsId);
  const locked = disabled || !!draft.correctsId;
  const result = sampleFor(data, draft);
  const kind = draft.kind ?? "energy";
  const record = "recordId" in draft;
  const mismatch = record ? draft.value === "demo-mismatch" : !validReading(Number(draft.reading));
  const action = mismatch ? "模拟拒收" : "接收样例";
  const props = { data, change, disabled, locked };
  if (!data.sources.length) return <Empty>本站暂无采集来源，请刷新演练。</Empty>;
  return (
    <form
      className="panel min-w-0 space-y-3 p-4 [&_button]:min-h-[36px] [&_button]:text-[length:var(--work-body)] [&_input]:h-[36px] [&_label]:text-[length:var(--work-label)]"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && "body" in result) send({ kind: "messages", body: result.body }, true);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="panel-title">
          {draft.correctsId ? `纠正拒收消息 · ${original?.messageNo ?? draft.correctsId}` : "接收虚构样例"}
        </h3>
        {draft.correctsId && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => change(draftFor(data, undefined, kind), "draft")}
          >
            取消纠正
          </Button>
        )}
      </div>
      {draft.correctsId && <p>来源、类别和关联已锁定，纠正需新消息号。</p>}
      <div className="grid min-w-0 items-end gap-3 @min-[580px]:grid-cols-2 @min-[920px]:grid-cols-3">
        <Picker
          label="推送类别"
          value={kind}
          options={Object.entries(categories)}
          disabled={locked}
          change={(next) => change({ ...draftFor(data, undefined, next as Kind), source: draft.source }, "draft")}
        />
        <Picker
          label="采集来源"
          value={draft.source}
          options={data.sources.map((s) => [s, sourceName(s)])}
          disabled={locked}
          change={(source) => change({ ...draft, source })}
        />
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="exchange-no">{draft.correctsId ? "新消息号" : "消息号"}</Label>
          <div className="flex flex-wrap gap-2 [&_input]:min-w-0 [&_input]:flex-[1_1_7rem]">
            <Input
              id="exchange-no"
              autoComplete="off"
              disabled={disabled}
              value={draft.messageNo}
              placeholder="例如 demo-001"
              onChange={(e) => change({ ...draft, messageNo: e.target.value })}
            />
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => change({ ...draft, messageNo: `demo-${Date.now()}` }, "number")}
            >
              生成样例号
            </Button>
          </div>
        </div>
      </div>
      {record ? <RecordFields {...props} draft={draft} /> : <EnergyFields {...props} draft={draft} />}
      {"occurredAt" in draft && (
        <Occurrence
          data={data}
          value={draft.occurredAt}
          change={(occurredAt) => change({ ...draft, occurredAt })}
          disabled={disabled}
        />
      )}
      {data.serverTime && !("occurredAt" in draft) && <p>旧版电量纠正不补发生时间，不参与延迟监控。</p>}
      <div className="flex flex-wrap items-center gap-3 border-t pt-3">
        <Button type="submit" disabled={disabled || "error" in result}>
          {draft.correctsId ? "提交纠正" : action}
        </Button>
        {mismatch && "body" in result && !draft.correctsId && (
          <span role="status" className="text-destructive">
            异常消息会触发拒收告警
          </span>
        )}
        {"error" in result && draft.messageNo && (
          <span role="status" className="text-muted-foreground">
            {result.error}
          </span>
        )}
      </div>
    </form>
  );
}

function messageLabel(m: Message) {
  if ("recordId" in m)
    return `${m.messageNo} · ${categories[m.kind]} · ${m.recordId} · V${m.recordVersion} · ${m.value}`;
  return `${m.messageNo} · 电量 · ${m.deviceId} · ${m.date} · ${m.kwh} kWh`;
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
  let hint = options.length ? "" : "当前来源暂无已接收消息";
  if (!subscription) hint = "请先订阅当前来源。";
  if (sent) hint = "已发布 · 重放仅查原结果，不消耗重试次数";
  const { disabled, send } = writer;
  const publish = (simulateFailure: boolean) =>
    pair && send({ kind: "publications", body: { ...pair, simulateFailure } });
  return (
    <section
      id="exchange-share"
      tabIndex={-1}
      aria-label="订阅与本地发布"
      className="panel focus-visible:outline-ring min-w-0 space-y-3 p-4 focus-visible:outline-2 [&_button]:min-h-[36px] [&_button]:text-[length:var(--work-body)] [&_label]:text-[length:var(--work-label)]"
    >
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
        options={options.map((m) => [m.id, messageLabel(m)])}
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
        {hint && <span className="text-muted-foreground">{hint}</span>}
      </div>
    </section>
  );
}
