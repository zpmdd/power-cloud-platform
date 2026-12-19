import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { types } from "../archive-filters";
import { type Action, allowed, type Context, type Drill, notice, states, steps, validRecord } from "./records";
import { type Draft, prepare, resolveRequest, type Submission } from "./submit";

export function History({ row, ctx }: { row: Drill; ctx: Context }) {
  return (
    <section aria-label="历史版本" className="space-y-2 border-t pt-3">
      <h3 className="font-medium">历史版本 · 最新在前</h3>
      <ol className="divide-y">
        {row.history
          .slice()
          .reverse()
          .map((step) => (
            <li key={step.version} className="space-y-1 py-2 wrap-anywhere">
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <span className="font-medium">
                  V{step.version} · {steps[step.action].label} · {states[step.status]}
                </span>
                <span className="text-muted-foreground text-xs">
                  {roles[step.role].name} · {timestamp(step.at)}
                </span>
              </div>
              <p>
                {step.title} · {ctx.devices.get(step.deviceId)}（{step.deviceId}）
              </p>
              {step.note && (
                <p className="whitespace-pre-wrap">
                  {step.action === "return" ? "退回原因" : "演练说明"}　{step.note}
                </p>
              )}
              <p className="text-muted-foreground text-xs">请求号 {step.requestId}</p>
            </li>
          ))}
      </ol>
    </section>
  );
}

type Props = {
  ctx: Context;
  selected: Drill | null;
  close: () => void;
  refresh: () => void;
  saved: (row: Drill, version: number) => void;
};

export function DrillDialog({ ctx, selected, close, refresh, saved }: Props) {
  const path = selected ? stationPath(ctx.stationId, `permit-drills/${encodeURIComponent(selected.id)}`) : null;
  const detail = useResource<Drill>(ctx.role, path);
  const invalid = detail.data !== undefined && !validRecord(ctx, detail.data, selected);
  const checked = invalid ? undefined : detail.data;
  const row = selected ? checked : null;
  const actions = row === undefined ? [] : allowed(ctx, row);
  const [changes, setChanges] = useState<Partial<Draft>>({});
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<{ request: Submission; conflict: boolean } | undefined>(undefined);
  const { busy, execute, failure } = useOperation();
  const locked = busy || Boolean(pending);
  const original: Draft = {
    type: row?.type ?? "work",
    title: row?.title ?? "",
    deviceId: row?.deviceId ?? "",
    note: "",
  };
  const draft = { ...original, ...changes };
  const dirty =
    Boolean(pending) || (Object.keys(original) as (keyof Draft)[]).some((key) => original[key] !== draft[key]);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    pending
      ? "本次演练回执尚未核对。离开会清除原请求号和输入，请先核对记录，避免重复填票。"
      : "离开会丢失未提交的演练内容。",
  );
  const warning = dirty ? "请先处理演练输入或未确认的回执。" : undefined;
  useScopeChangeNotice(busy ? "正在核对演练请求，请稍候。" : warning, {
    navigation: true,
  });
  const last = row?.history.at(-1);
  const next = Object.values(steps).find((step) => step.from === row?.status);

  function change(patch: Partial<Draft>) {
    if (locked) return;
    setMessage("");
    setChanges((previous) => ({ ...previous, ...patch }));
  }

  function run(request: Submission, checkOnly = false) {
    if (busy || (pending && (pending.request !== request || (pending.conflict && !checkOnly)))) return;
    setMessage("");
    void execute(
      (signal) => resolveRequest(ctx, request, signal, checkOnly),
      (result) => {
        if (result.kind === "saved") {
          saved(result.row, (request.before?.version ?? 0) + 1);
          return;
        }
        setMessage(result.message);
        if (result.kind === "edit") {
          setPending(undefined);
        } else {
          setPending({ request, conflict: Boolean(pending?.conflict) || result.kind === "conflict" });
        }
      },
    );
  }

  function submit(action: Action) {
    if (locked || row === undefined) return;
    const request = prepare(ctx, row, action, draft);
    if (typeof request === "string") setMessage(request);
    else run(request);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) confirmDiscard(close);
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader className="bg-popover sticky top-0 pr-6 pb-1">
          <DialogTitle>{selected ? "演练明细" : "填票演练"}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {ctx.stationId} · {row?.notice ?? notice}
          </DialogDescription>
        </DialogHeader>
        {row === undefined && (
          <Pending
            error={invalid ? "演练明细与所选记录或历史版本不符，请重试或返回刷新。" : detail.error}
            reload={detail.reload}
          />
        )}
        {row && (
          <div className="bg-muted/50 space-y-1 rounded-lg p-3 wrap-anywhere">
            <div className="flex flex-wrap justify-between gap-1 font-medium">
              <span>
                {types[row.type]} · {row.title}
              </span>
              <span>
                {states[row.status]} · V{row.version}
              </span>
            </div>
            <p>
              {ctx.devices.get(row.deviceId)}（{row.deviceId}）
            </p>
            <p className="text-muted-foreground text-xs">演练编号 {row.id}</p>
            {last?.action === "return" && <p className="text-destructive whitespace-pre-wrap">退回原因　{last.note}</p>}
            {!actions.length && (
              <p className="text-muted-foreground text-xs">
                {next
                  ? `当前身份仅可查阅。下一步由符合演练条件的${roles[next.role].name}接续。`
                  : "演练已结束，仅保存流程回执。"}
              </p>
            )}
          </div>
        )}
        {actions.length > 0 && (
          <>
            <fieldset disabled={locked} className="grid min-w-0 gap-3">
              <legend className="text-muted-foreground mb-2 text-xs">
                仅填写虚构内容，请勿输入个人信息、签名或现场指令。
              </legend>
              {!row && (
                <div className="grid gap-1.5">
                  <Label htmlFor="drill-type">票种</Label>
                  <Select
                    value={draft.type}
                    disabled={locked}
                    onValueChange={(value) => change({ type: value as Draft["type"] })}
                  >
                    <SelectTrigger id="drill-type" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(types).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {(!row || actions.includes("resubmit")) && (
                <>
                  <div className="grid gap-1.5">
                    <Label htmlFor="drill-device">本站设备</Label>
                    <Select value={draft.deviceId} disabled={locked} onValueChange={(deviceId) => change({ deviceId })}>
                      <SelectTrigger id="drill-device" className="w-full">
                        <SelectValue placeholder="选择演练设备" />
                      </SelectTrigger>
                      <SelectContent>
                        {Array.from(ctx.devices, ([id, name]) => (
                          <SelectItem key={id} value={id}>
                            {name} · {id}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="drill-title">虚构主题（最多 100 字）</Label>
                    <Input
                      id="drill-title"
                      value={draft.title}
                      onChange={(e) => change({ title: e.target.value })}
                      placeholder="例如　月度资料核对（虚构）"
                    />
                  </div>
                </>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="drill-note">
                  演练说明（{actions.includes("return") ? "退回时必填" : "选填"}，最多 500 字）
                </Label>
                <Textarea
                  id="drill-note"
                  rows={2}
                  value={draft.note}
                  onChange={(e) => change({ note: e.target.value })}
                />
              </div>
            </fieldset>
            {(message || failure) && (
              <p role="alert" className="text-destructive wrap-anywhere">
                {message || failure?.message}
              </p>
            )}
            {pending && (
              <div className="text-muted-foreground space-y-1 text-xs wrap-anywhere">
                <p>
                  {steps[pending.request.action].label} · 请求号 {pending.request.body.requestId}
                </p>
                <p>
                  {pending.conflict
                    ? "请先核对历史，重新读取后再决定下一步。"
                    : "请先核对回执。按原请求重试会使用同一请求号和内容。"}
                </p>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {busy && <p role="status">正在处理演练请求…</p>}
              {!busy && pending && (
                <>
                  <Button variant="outline" onClick={() => run(pending.request, true)}>
                    核对回执
                  </Button>
                  {pending.conflict ? (
                    <Button onClick={() => confirmDiscard(refresh)}>重新读取清单</Button>
                  ) : (
                    <Button onClick={() => run(pending.request)}>按原请求重试</Button>
                  )}
                </>
              )}
              {!locked &&
                actions.map((action) => (
                  <Button
                    key={action}
                    variant={action === "return" ? "outline" : "default"}
                    onClick={() => submit(action)}
                  >
                    {steps[action].label}
                  </Button>
                ))}
            </div>
          </>
        )}
        {row && <History row={row} ctx={ctx} />}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => confirmDiscard(close)}>
            返回清单
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
