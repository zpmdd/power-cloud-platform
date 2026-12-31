import { useId, useState } from "react";

import { CircleStop, ListMinus } from "lucide-react";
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
import { focusDialogTitle } from "./dialog-focus";
import { type PlanChange, type StopImpact, savePlanChange, stopScope } from "./plan-stop";
import { type Plan, planPath } from "./production";

export type StopTarget = PlanChange & { plan: Plan; row: boolean; trigger: HTMLButtonElement };

export function StopTrigger({
  plan,
  row = false,
  wholePlan = false,
  open,
}: {
  plan?: Plan;
  row?: boolean;
  wholePlan?: boolean;
  open: (target: StopTarget) => void;
}) {
  const label = wholePlan ? "停止整份方案新派" : "停止新派";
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
          ? `${label} · ${row ? "本行" : "所选"}生产方案 · ${plan.name} · ${plan.id}`
          : `${label} · 请选择本页一份可派生产方案`
      }
      onClick={(event) => plan && open({ action: "stopDispatch", plan, row, trigger: event.currentTarget })}
    >
      {!row && <CircleStop />}
      {row && wholePlan ? "停派全案" : label}
    </Button>
  );
}

export function RetireTrigger({
  target,
  row = false,
  open,
}: {
  target?: Extract<PlanChange, { action: "retireWorkTask" }> & { plan: Plan };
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
      disabled={!target}
      aria-label={
        target
          ? `退出编排 · ${row ? "本行" : "所选"}追加任务 · ${target.plan.id} · V${target.plan.version} · ${target.task.title} · ${target.task.id}`
          : "退出编排 · 请选择一条可用的追加任务"
      }
      onClick={(event) => target && open({ ...target, row, trigger: event.currentTarget })}
    >
      {!row && <ListMinus />}
      退出编排
    </Button>
  );
}

type Scope = NonNullable<ReturnType<typeof stopScope>>;

export function StopSummary({ impact, scope }: { impact: StopImpact; scope: Scope }) {
  const { plan, itemCount, workTaskCount, workTaskId } = impact;
  const retiring = plan.workTasks?.find((task) => task.id === workTaskId);
  const { orders, requests } = scope;
  return (
    <div className="bg-muted/60 space-y-3 rounded-lg p-3 text-sm tabular-nums">
      {retiring && (
        <div className="space-y-1 border-b pb-2">
          <p className="font-medium">
            本次仅退出　{retiring.title} · {retiring.id}
          </p>
          <p>
            {retiring.category} · {retiring.cycle} · 执行月份 {retiring.months.join("、")} 月 · {retiring.items.length}{" "}
            个执行项
          </p>
          <p>下列数量均按整份方案统计，工单和待预审申请不能据此归到本条任务。</p>
        </div>
      )}
      <div>
        <p className="font-medium">
          整份方案{retiring && "（退出前）"} · {workTaskCount} 项任务 · {itemCount} 个执行项
        </p>
        <p>
          {retiring && "保留"}主任务　{plan.title} · {plan.items.length} 个执行项
        </p>
        {plan.workTasks
          ?.filter((task) => task.id !== workTaskId)
          .map((task) => (
            <p key={task.id}>
              {retiring && "保留"}追加任务　{task.title} · {task.id} · {task.items.length} 个执行项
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
            {retiring && ` · 原计划 ${request.startDate} 至 ${request.endDate}`}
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
  refresh: (verified?: true) => void;
}) {
  const { plan, trigger, row } = target;
  const retiring = target.action === "retireWorkTask";
  const action = retiring ? "退出编排" : "停止新派";
  const endpoint = retiring ? `retire-impact?workTaskId=${encodeURIComponent(target.task.id)}` : "stop-impact";
  const { station, role, actorId } = useStation();
  const reasonId = useId();
  const [input, setInput] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, failure, execute } = useOperation();
  const changed = stale || plan.stationId !== station.id || role !== "operator";
  const resource = useResource<StopImpact>(
    role,
    changed ? null : `${planPath(station.id, plan.id)}/${endpoint}`,
    JSON.stringify([actorId, plan.version]),
  );
  const impact = resource.data;
  const scope = impact && stopScope(plan, impact, target);
  const reload = changed || (impact !== undefined && !scope?.snapshot) || failure?.conflict;
  const reason = trimFormText(input);
  const dirty = !!input || confirmed;
  const valid = !!reason && Array.from(input).length <= 1000;
  const blocked = busy || reload || !scope?.snapshot;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, `放弃本次${action}的原因和确认？`);
  useScopeChangeNotice(busy || dirty ? `请先完成或取消${action}。` : undefined, { month: true, navigation: true });

  function cancel() {
    if (!busy) confirmDiscard(reload ? refresh : close);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy}
        onOpenAutoFocus={focusDialogTitle}
        onPointerDownOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>{retiring ? "追加任务退出编排" : "停止整份生产方案新派"}</DialogTitle>
          <DialogDescription>
            {station.name} · {plan.stationId} · {row ? "本行" : "所选"}
            {retiring ? "追加任务" : "生产方案"}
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
            <p role="alert">当前服务未提供本方案的{action}依据，暂不能办理。</p>
          ) : (
            <Pending {...resource} />
          ))}
        <p className="text-muted-foreground text-sm">
          {retiring
            ? "方案将新增一版，本条追加任务退出后续编排。原任务与执行项仍可按旧版查看。主任务继续用于默认下达、批量、导入和预审。"
            : "整份方案将留版只读，主任务和全部追加任务一起停止新派。单张、批量、导入、项目部下达及新预审均不再选用本方案。"}
          已派工单仍按原件办理，不自动撤派。旧待审申请保留，只能按原流程退回。
        </p>
        <form
          id={`${reasonId}-form`}
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked || !confirmed || !valid || !impact) return;
            void execute(
              (signal) => savePlanChange(signal, role, actorId, impact, target, reason, confirmed),
              (version) => {
                toast.success(retiring ? "追加任务已退出编排" : "生产方案已停止新派", {
                  description: `${plan.name} · ${plan.id} · V${version}${retiring ? ` · 任务 ${target.task.id}` : ""}`,
                });
                refresh(true);
              },
            );
          }}
        >
          <fieldset disabled={blocked} className="grid gap-3 text-sm">
            <label htmlFor={reasonId} className="grid gap-1.5">
              {action}原因（必填，最多 1,000 字）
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
                className="accent-primary mt-0.5 size-4 shrink-0"
                required
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              {retiring
                ? `我已核对方案版本与影响范围，确认仅让追加任务 ${target.task.id} 退出编排。`
                : "已核对本站方案编号、版本、任务及影响，确认整份方案停止新派。"}
            </label>
          </fieldset>
          <Failure failure={failure} onRefresh={cancel} />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            {reload ? "关闭并刷新" : "取消"}
          </Button>
          <Button
            type="submit"
            form={`${reasonId}-form`}
            variant="destructive"
            disabled={blocked || !valid || !confirmed}
          >
            {busy ? "正在提交并核对…" : `确认${action}`}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
