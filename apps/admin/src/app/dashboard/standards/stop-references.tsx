import { useId, useState } from "react";

import { toast } from "sonner";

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
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { currentPlan } from "../plans/plan-data";
import type { Catalog, Configuration, Standard } from "./shared";
import type { StopTarget } from "./standard-tables";

type Summary = StopTarget["standard"];
type Binding = { plan: Configuration; version: number };
type Receipt = Standard & { previousVersion: number; confirmed: boolean };

function hasText(value: unknown) {
  return typeof value === "string" && !!value.trim();
}

function sameStandard(target: Summary, record: Summary | Standard) {
  return (
    record.stationId === target.stationId &&
    record.id === target.id &&
    record.name === target.name &&
    record.groupName === target.groupName &&
    record.deviceType === target.deviceType &&
    record.inspectionType === target.inspectionType &&
    record.sortOrder === target.sortOrder &&
    JSON.stringify(record.inspectionAreas) === JSON.stringify(target.inspectionAreas)
  );
}

// 仅从最新目录的现行方案读绑定。停用仍计入，已移出或已换绑的历史引用不计入。
export function currentBindings(standard: Summary, catalog: Catalog) {
  if (catalog.stationId !== standard.stationId || !Array.isArray(catalog.items) || !Array.isArray(catalog.plans))
    return;
  const [row, duplicate] = catalog.items.filter((item) => item.id === standard.id);
  if (
    !row ||
    duplicate ||
    !sameStandard(standard, row) ||
    !Number.isSafeInteger(row.version) ||
    row.version < 1 ||
    row.version !== standard.version ||
    !Number.isSafeInteger(row.itemCount) ||
    row.itemCount < 0 ||
    row.itemCount !== standard.itemCount ||
    row.referenceStopped
  )
    return;

  const bindings: Binding[] = [];
  const ids = new Set<string>();
  for (const plan of catalog.plans) {
    if (plan.stationId !== standard.stationId) return;
    if (plan.removed === true) continue;
    if (
      !currentPlan(plan) ||
      !hasText(plan.id) ||
      ids.has(plan.id) ||
      !hasText(plan.name) ||
      typeof plan.enabled !== "boolean" ||
      !Number.isSafeInteger(plan.version) ||
      plan.version < 0 ||
      !Array.isArray(plan.bindings) ||
      (plan.version === 0) !== (plan.bindings.length === 0) ||
      plan.bindings.some((ref) => !hasText(ref.id) || !Number.isSafeInteger(ref.version) || ref.version < 1)
    )
      return;
    ids.add(plan.id);
    const [bound, repeated] = plan.bindings.filter((ref) => ref.id === standard.id);
    if (repeated || (bound && bound.version > standard.version)) return;
    if (bound) bindings.push({ plan, version: bound.version });
  }
  return bindings;
}

export function StopSummary({ standard, bindings }: { standard: Summary; bindings: Binding[] }) {
  return (
    <div className="space-y-3 text-sm wrap-anywhere">
      <div className="space-y-1">
        <p className="font-semibold whitespace-pre-wrap">
          {standard.name} · {standard.id}
        </p>
        <p className="whitespace-pre-wrap">
          分组 {standard.groupName ?? standard.deviceType} · {standard.itemCount} 项 · 当前 V{standard.version} → 留存 V
          {standard.version + 1}
        </p>
      </div>
      <section className="rounded-lg border p-3">
        <h3 className="font-medium">本站现行引用方案（{bindings.length}）</h3>
        {bindings.length > 0 && (
          <ul className="divide-y">
            {bindings.map(({ plan, version }) => (
              <li key={plan.id} className="py-2 last:pb-0">
                <p className="whitespace-pre-wrap">
                  {plan.name} · {plan.id}
                </p>
                <p className="text-muted-foreground">
                  方案 V{plan.version}（{plan.enabled ? "启用" : "停用"}） · 沿用标准 V{version}
                </p>
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground mt-2 text-xs">含停用方案。已移出或已换绑的历史引用不计入。</p>
      </section>
      <p>
        停止后，标准原号只读，不能新增引用或换版。原方案保留已绑定的版本，启用时仍可按原版派发。已派工单和历史版本保留。
      </p>
    </div>
  );
}

export function StopReferences({
  standard,
  trigger,
  stale,
  close,
  reload,
}: StopTarget & { stale: boolean; close: () => void; reload: () => void }) {
  const { station, role, actorId } = useStation();
  const { stationId, id, name, version } = standard;
  const directory = useResource<Catalog>(role, stale ? null : stationPath(station.id, "standards"));
  const bindings = directory.data && currentBindings(standard, directory.data);
  const changed = stale || (!!directory.data && !bindings);
  const { busy, failure, execute } = useOperation();
  const reasonId = useId();
  const [input, setInput] = useState("");
  const [confirmed, confirm] = useState(false);
  const reason = trimFormText(input);
  const valid = !!reason && Array.from(reason).length <= 200 && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(reason);
  const mustReload = changed || failure?.conflict;
  const blocked = busy || mustReload || !bindings;
  const allowed = !blocked && confirmed && valid;
  const dirty = !!input || confirmed;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "放弃停止新引用的原因和确认？");
  useScopeChangeNotice(busy || dirty ? "请先完成或取消停止新引用。" : undefined, { navigation: true });

  function refresh() {
    close();
    reload();
  }

  function cancel() {
    if (!busy) confirmDiscard(mustReload ? refresh : close);
  }

  async function submit(signal: AbortSignal) {
    requireCurrentActor({ stationId, role, actorId }, signal);
    const path = stationPath(stationId, `standards/${encodeURIComponent(id)}/stop-references`);
    const unknown = "停止新引用的结果未确认，请刷新后核对标准版本历史，勿重复提交。";
    const record = await jsonRequest<Receipt>(role, path, signal, {
      method: "POST",
      body: { stationId, id, name, version, confirmed, reason },
    }).catch((error: unknown) => {
      signal.throwIfAborted();
      if (error instanceof ApiError && error.status !== 408 && error.status < 500) throw error;
      throw new ApiError(unknown, 409);
    });
    if (
      !record ||
      !sameStandard(standard, record) ||
      record.previousVersion !== version ||
      record.version !== version + 1 ||
      record.referenceStopped !== true ||
      record.confirmed !== true ||
      record.role !== role ||
      record.reason !== reason ||
      !Array.isArray(record.items) ||
      record.items.length !== standard.itemCount ||
      typeof record.at !== "string" ||
      !Number.isFinite(Date.parse(record.at))
    )
      throw new ApiError(unknown, 409);
    return record;
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl"
        showCloseButton={!busy}
        onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>停止新引用</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {stationId}
          </DialogDescription>
        </DialogHeader>
        {changed && <Pending error="标准或方案目录已变化，请刷新后重新核对。" reload={cancel} />}
        {!changed && (bindings ? <StopSummary standard={standard} bindings={bindings} /> : <Pending {...directory} />)}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!allowed) return;
            void execute(submit, (record) => {
              toast.success(`标准「${record.name}」已停止新引用 · V${record.version}`);
              refresh();
            });
          }}
        >
          <fieldset disabled={blocked} className="min-w-0 space-y-3 text-sm">
            <label htmlFor={reasonId} className="grid gap-1.5">
              停止新引用原因（必填，单行，最多 200 字）
              <Input id={reasonId} required value={input} onChange={(event) => setInput(event.target.value)} />
            </label>
            {!!input && !valid && (
              <p className="text-destructive" role="status">
                请填写 1 至 200 字的单行原因。
              </p>
            )}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                required
                checked={confirmed}
                className="mt-1"
                onChange={(event) => confirm(event.target.checked)}
              />
              我已核对标准编号、版本和本站方案引用，确认停止这条标准的新引用。
            </label>
          </fieldset>
          <Failure failure={failure} onRefresh={cancel} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {mustReload ? "关闭并刷新" : "取消"}
            </Button>
            <Button type="submit" variant="destructive" disabled={!allowed}>
              {busy ? "正在提交…" : "确认停止新引用"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
