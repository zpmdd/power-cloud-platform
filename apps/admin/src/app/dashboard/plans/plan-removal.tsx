import { useId, useState } from "react";

import { ListMinus } from "lucide-react";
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
import { ApiError, jsonRequest, requireCurrentActor } from "@/lib/api";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { Issued } from "../standards/changes";
import { cycles } from "../standards/plan-editor";
import type { Configuration, PlanImpact, Revision } from "../standards/shared";
import { configurationProblem, currentPlan, detailPath, type PlanRow } from "./plan-data";
import { RowMore } from "./row-more";

type Receipt = Configuration & Revision & { confirmed: boolean; canAssign: boolean };
type Target = { plan: Configuration; trigger: HTMLButtonElement };

export function selectedRemoval(checked: PlanRow[], page: PlanRow[]) {
  const plan = checked.length === 1 ? checked[0] : undefined;
  return plan && page.includes(plan) && !("legacy" in plan) ? plan : undefined;
}

function validCount(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}

function validText(value: string, limit: number) {
  return !!value.trim() && Array.from(value).length <= limit && !/[\p{Cc}\p{Cs}]/u.test(value);
}

export function removable(plan: Configuration, stationId: string) {
  const { version, bindings, plannedExecutionCount } = plan;
  return (
    plan.stationId === stationId &&
    currentPlan(plan) &&
    !!plan.id.trim() &&
    validText(plan.name, 80) &&
    validCount(version) &&
    version > 0 &&
    version < Number.MAX_SAFE_INTEGER &&
    typeof plan.enabled === "boolean" &&
    validText(plan.workPlan, 80) &&
    cycles.includes(plan.cycle) &&
    (!plan.description || validText(plan.description, 300)) &&
    (plannedExecutionCount == null || validCount(plannedExecutionCount)) &&
    bindings.length > 0 &&
    bindings.length <= 12 &&
    new Set(bindings.map((ref) => ref.id)).size === bindings.length &&
    bindings.every(
      (ref) =>
        validText(ref.id, 80) && Number.isSafeInteger(ref.version) && ref.version > 0 && ref.version <= 2147483647,
    )
  );
}

// 移出版仅增加留存信息，原启停、未填和显式零值、标准顺序都必须保留。
function sameConfiguration(plan: Configuration, next: Configuration) {
  return (
    plan.stationId === next.stationId &&
    plan.id === next.id &&
    plan.name === next.name &&
    plan.enabled === next.enabled &&
    plan.workPlan === next.workPlan &&
    plan.cycle === next.cycle &&
    plan.description === next.description &&
    plan.plannedExecutionCount === next.plannedExecutionCount &&
    Array.isArray(next.bindings) &&
    plan.bindings.length === next.bindings.length &&
    plan.bindings.every(
      ({ id, version }, index) => id === next.bindings[index]?.id && version === next.bindings[index]?.version,
    )
  );
}

function matchesImpact(plan: Configuration, impact: PlanImpact) {
  const { plan: latest, taskCount, versionTaskCount, unversionedTaskCount } = impact;
  return (
    latest &&
    sameConfiguration(plan, latest) &&
    !configurationProblem(plan, latest) &&
    [taskCount, versionTaskCount, unversionedTaskCount].every(validCount) &&
    versionTaskCount + unversionedTaskCount <= taskCount
  );
}

export function matchesRemoval(plan: Configuration, record: Receipt | null, reason: string) {
  return (
    !!record &&
    sameConfiguration(plan, record) &&
    record.version === plan.version + 1 &&
    record.removed === true &&
    record.confirmed === true &&
    record.canAssign === false &&
    record.role === "operator" &&
    record.reason === reason &&
    typeof record.at === "string" &&
    Number.isFinite(Date.parse(record.at))
  );
}

export function RemovalTrigger({
  plan,
  row,
  onClick,
}: {
  plan?: Configuration;
  row?: boolean;
  onClick: (trigger: HTMLButtonElement) => void;
}) {
  const hint = plan ? "移出后不再新派，已生成任务不受影响" : "请选择本页一个已配置的本站方案";
  if (row) {
    const name = plan ? `移出目录 · 本行 · ${plan.name} · ${plan.id}` : "移出目录";
    return <RowMore row={name} actions={[{ label: "移出目录", name, hint, disabled: !plan, select: onClick }]} />;
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="text-destructive"
      disabled={!plan}
      aria-haspopup="dialog"
      aria-label={plan ? `移出目录 · 所选 · ${plan.name} · ${plan.id}` : "移出目录"}
      title={hint}
      onClick={(event) => onClick(event.currentTarget)}
    >
      <ListMinus /> 移出目录
    </Button>
  );
}

export function RemovePlan({ plan, row, reload }: { plan?: Configuration; row?: boolean; reload: () => void }) {
  const { station, role } = useStation();
  const [target, open] = useState<Target>();
  if (role !== "operator") return null;
  const eligible = plan && removable(plan, station.id) ? plan : undefined;
  return (
    <>
      <RemovalTrigger plan={eligible} row={row} onClick={(trigger) => eligible && open({ plan: eligible, trigger })} />
      {target && (
        <RemovalDialog {...target} stale={eligible !== target.plan} close={() => open(undefined)} reload={reload} />
      )}
    </>
  );
}

function RemovalDialog({
  plan,
  trigger,
  stale,
  close,
  reload,
}: Target & {
  stale: boolean;
  close: () => void;
  reload: () => void;
}) {
  const { role, station, actorId } = useStation();
  const reasonId = useId();
  const path = detailPath(plan.stationId, plan.id);
  const impact = useResource<PlanImpact>(role, stale ? null : `${path}/impact`);
  const { busy, failure, execute } = useOperation();
  const [input, setInput] = useState("");
  const [confirmed, confirm] = useState(false);
  const reason = trimFormText(input);
  const dirty = !!input || confirmed;
  const changed = stale || (!!impact.data && !matchesImpact(plan, impact.data));
  const mustReload = changed || failure?.conflict;
  const blocked = busy || mustReload || !impact.data;
  const validReason = validText(reason, 200);
  const allowed = !blocked && confirmed && validReason;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "放弃本次移出原因和确认？");
  useScopeChangeNotice(busy || dirty ? "请先完成或取消巡检方案移出。" : undefined, { navigation: true });

  function refresh() {
    close();
    reload();
  }
  function cancel() {
    if (!busy) confirmDiscard(mustReload ? refresh : close);
  }

  async function submit(signal: AbortSignal) {
    const { stationId, id, name, version } = plan;
    requireCurrentActor({ stationId, role, actorId }, signal);
    const unknown = "移出结果未确认，请重新加载并查阅已移出方案，勿重复提交。";
    const record = await jsonRequest<Receipt>(role, `${path}/remove`, signal, {
      method: "POST",
      body: { stationId, id, name, version, confirmed, reason },
    }).catch((error: unknown) => {
      signal.throwIfAborted();
      if (error instanceof ApiError && error.status !== 408 && error.status < 500) throw error;
      throw new ApiError(unknown, 409);
    });
    if (!matchesRemoval(plan, record, reason)) throw new ApiError(unknown, 409);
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
          <DialogTitle>移出巡检方案</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {plan.stationId} · 运行员
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1 text-sm wrap-anywhere">
          <p className="font-semibold whitespace-pre-wrap">
            {plan.name} · {plan.id}
          </p>
          <p>
            当前 V{plan.version}（{plan.enabled ? "启用" : "停用"}）→ 留存 V{plan.version + 1}
          </p>
          <p>
            {plan.workPlan} · {plan.cycle} · 绑定 {plan.bindings.length} 项标准
          </p>
        </div>
        {changed && <Pending error="方案或影响已变化，请重新加载后核对。" reload={cancel} />}
        {!changed && (impact.data ? <Issued impact={impact.data} /> : <Pending {...impact} />)}
        <p className="text-sm">
          移出后退出现行目录，不能再新增引用、启用或派发新任务。已派任务不受影响，原编号、历史版本和标准绑定可在“已移出方案”查阅。仅需暂停新派时请使用状态开关。
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!allowed) return;
            void execute(submit, (record) => {
              toast.success(`方案「${record.name}」已移出目录 · V${record.version}`, {
                description: "可在“已移出方案”查阅历史与影响。",
              });
              refresh();
            });
          }}
          className="space-y-4"
        >
          <fieldset disabled={blocked} className="min-w-0 space-y-3 text-sm">
            <label htmlFor={reasonId} className="grid gap-1.5">
              移出原因（必填，单行，最多 200 字）
              <Input id={reasonId} required value={input} onChange={(event) => setInput(event.target.value)} />
            </label>
            {!!input && !validReason && (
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
              我已核对本站方案的编号、版本和影响，确认移出目录。
            </label>
          </fieldset>
          <Failure failure={failure} onRefresh={cancel} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {mustReload ? "关闭并刷新" : "取消"}
            </Button>
            <Button type="submit" variant="destructive" disabled={!allowed}>
              {busy ? "正在移出…" : "确认移出目录"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
