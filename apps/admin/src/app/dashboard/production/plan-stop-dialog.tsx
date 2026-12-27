import { useId, useState } from "react";

import { CircleStop } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { type StopImpact, stopDispatch, stopScope } from "./plan-stop";
import { type Plan, planPath } from "./production";

export type StopTarget = { plan: Plan; row: boolean; trigger: HTMLButtonElement };

export function StopTrigger({
  plan,
  row = false,
  open,
}: {
  plan?: Plan;
  row?: boolean;
  open: (target: StopTarget) => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={row ? "ghost" : "outline"}
      className="text-destructive"
      aria-haspopup="dialog"
      disabled={!plan}
      aria-label={
        plan
          ? `停止新派 · ${row ? "本行" : "所选"}生产方案 · ${plan.name} · ${plan.id}`
          : "停止新派 · 请选择本页一份可派生产方案"
      }
      onClick={(event) => plan && open({ plan, row, trigger: event.currentTarget })}
    >
      <CircleStop />
      停止新派
    </Button>
  );
}

type Scope = NonNullable<ReturnType<typeof stopScope>>;

export function StopSummary({ impact, scope }: { impact: StopImpact; scope: Scope }) {
  const { plan, itemCount, workTaskCount } = impact;
  const { orders, requests } = scope;
  return (
    <div className="bg-muted/60 space-y-3 rounded-lg p-3 text-sm tabular-nums">
      <div>
        <p className="font-medium">
          整份方案 · {workTaskCount} 项任务 · {itemCount} 个执行项
        </p>
        <p>
          主任务　{plan.title} · {plan.items.length} 个执行项
        </p>
        {plan.workTasks?.map((task) => (
          <p key={task.id}>
            追加任务　{task.title} · {task.id} · {task.items.length} 个执行项
          </p>
        ))}
      </div>
      <div>
        <p className="font-medium">各版工单 · 全部月份</p>
        {orders ? (
          <>
            <p>
              累计下达 {orders.issued} 张 · 有效（含归档）{orders.effective} 张 · 已撤留存 {orders.withdrawn} 张
            </p>
            <p>
              有效单中在办 {orders.inProgressCount} 张 · 全部工单中曾提交 {orders.executed} 张（按原单号计，不另加总）
            </p>
          </>
        ) : (
          <p>累计、有效、在办、已撤及曾提交数量待核</p>
        )}
      </div>
      <div>
        <p className="font-medium">待预审申请（未下达）　{requests ? `${requests.length} 条` : "数量及引用版待核"}</p>
        {requests?.map((request) => (
          <p key={request.id}>
            申请 {request.id} · 申请 V{request.version} · 引用方案 V{request.planVersion}
          </p>
        ))}
      </div>
    </div>
  );
}

export function StopDialog({
  target,
  stale,
  close,
  refresh,
}: {
  target: StopTarget;
  stale: boolean;
  close: () => void;
  refresh: () => void;
}) {
  const { plan, trigger, row } = target;
  const { station, role, actorId } = useStation();
  const reasonId = useId();
  const [input, setInput] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, failure, execute } = useOperation();
  const changed = stale || plan.stationId !== station.id || role !== "operator";
  const resource = useResource<StopImpact>(
    role,
    changed ? null : `${planPath(station.id, plan.id)}/stop-impact`,
    JSON.stringify([actorId, plan.version]),
  );
  const impact = resource.data;
  const scope = impact && stopScope(plan, impact);
  const reload = changed || (impact !== undefined && !scope?.snapshot) || failure?.conflict;
  const reason = trimFormText(input);
  const dirty = !!input || confirmed;
  const valid = !!reason && Array.from(input).length <= 1000;
  const blocked = busy || reload || !scope?.snapshot;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "放弃本次停止新派的原因和确认？");
  useScopeChangeNotice(busy || dirty ? "请先完成或取消停止新派。" : undefined, { month: true, navigation: true });

  function cancel() {
    if (!busy) confirmDiscard(reload ? refresh : close);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy}
        onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>停止整份生产方案新派</DialogTitle>
          <DialogDescription>
            {station.name} · {plan.stationId} · {row ? "本行" : "所选"}生产方案
          </DialogDescription>
        </DialogHeader>
        <p className="font-medium whitespace-pre-wrap">
          {plan.name} · {plan.id} · V{plan.version}
        </p>
        {(changed || (impact !== undefined && !scope)) && (
          <p role="alert">所选方案或原版内容无法核对，请刷新后重选。</p>
        )}
        {!changed && impact && scope && (
          <>
            <StopSummary impact={impact} scope={scope} />
            {!scope.snapshot && <p role="alert">影响范围尚未核清，不能确认。请刷新后核对原单和待审申请。</p>}
          </>
        )}
        {!changed &&
          impact === undefined &&
          (resource.errorStatus === 404 ? (
            <p role="alert">当前服务未提供本方案的停止新派依据，暂不能办理。</p>
          ) : (
            <Pending {...resource} />
          ))}
        <p className="text-muted-foreground text-sm">
          整份方案将留版只读，主任务和全部追加任务一起停止新派。单张、批量、导入、项目部下达及新预审均不再选用本方案。已派工单仍按原件办理，不自动撤派。旧待审申请保留，只能按原流程退回。
        </p>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked || !confirmed || !valid || !impact) return;
            void execute(
              (signal) => stopDispatch(signal, role, actorId, impact, { selected: plan, reason, confirmed }),
              (version) => {
                toast.success("生产方案已停止新派", { description: `${plan.name} · ${plan.id} · V${version}` });
                refresh();
              },
            );
          }}
        >
          <fieldset disabled={blocked} className="grid gap-3 text-sm">
            <label htmlFor={reasonId} className="grid gap-1.5">
              停止新派原因（必填，最多 1,000 字）
              <Textarea id={reasonId} required value={input} onChange={(event) => setInput(event.target.value)} />
            </label>
            {!!input && !valid && (
              <p role="status" className="text-destructive">
                请填写有效原因，含首尾空白最多 1,000 字。
              </p>
            )}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                required
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              我已核对本站方案编号、版本、任务和影响范围，确认停止整份方案新派。
            </label>
          </fieldset>
          <Failure failure={failure} onRefresh={cancel} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {reload ? "关闭并刷新" : "取消"}
            </Button>
            <Button type="submit" variant="destructive" disabled={blocked || !valid || !confirmed}>
              {busy ? "正在提交并核对…" : "确认停止新派"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
