import { useState } from "react";

import { History } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { useDialogSteps } from "./dialog-focus";
import {
  type ApprovalRequest,
  actOnRequest,
  availableActions,
  displayApprovalNote,
  requestActions,
  requestDates,
  requestPath,
  requestPlanLabel,
  requestPlanTitle,
  requestStates,
  submitRequest,
} from "./preapproval";
import { datesFor, instruction, type Plan, projectName, type Schedule, scheduleError } from "./production";
import { ScheduleFields } from "./schedule-fields";

type Props = {
  source: Plan | ApprovalRequest;
  plans: Plan[];
  currentProject?: string;
  close: () => void;
  refresh: () => void;
  saved: (request: ApprovalRequest) => void;
};

type PendingRequest = Parameters<typeof submitRequest>[3] | "approve" | "return" | "resubmit";

export function PlanItems({ plan }: { plan: Plan | ApprovalRequest }) {
  return (
    <div className="bg-muted/60 min-w-0 space-y-1.5 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
      <p className="font-medium">
        {"status" in plan ? requestPlanTitle(plan) : `${plan.name} · #${plan.id} · V${plan.version}`}
      </p>
      <p>
        {plan.title} · {plan.category} · {plan.cycle}
      </p>
      {plan.description && <p className="whitespace-pre-wrap">方案说明　{plan.description}</p>}
      {"status" in plan && (
        <>
          <p>送审项目部　{projectName(plan)}</p>
          <p className="tabular-nums">{requestDates(plan)}</p>
        </>
      )}
      <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
        {!plan.items?.length && <li>未记录执行项</li>}
        {plan.items?.map((item) => (
          <li key={item.id}>
            {item.label} · {instruction(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RequestHistory({ request }: { request: ApprovalRequest }) {
  if (!request.history?.length) return <p className="text-muted-foreground text-sm">未记录预审历史</p>;
  return (
    <details className="min-w-0 border-t pt-3 text-sm" open={request.status === "approved"}>
      <summary className="cursor-pointer font-medium">
        <History className="mr-1 inline size-3.5" />
        预审记录（{request.history.length}）<span className="text-muted-foreground text-xs font-normal">东八区</span>
      </summary>
      <ol className="mt-3 space-y-3">
        {request.history.map((entry) => (
          <li key={entry.version} className="space-y-1 border-l-2 pl-3 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="font-medium">{requestActions[entry.action]}</span>
              <span className="text-muted-foreground text-xs">
                V{entry.version} · {roles[entry.role].name}
              </span>
              <time dateTime={entry.at} className="text-muted-foreground text-xs tabular-nums sm:ml-auto">
                {timestamp(entry.at)}
              </time>
            </div>
            <p className="whitespace-pre-wrap">{displayApprovalNote(entry.note)}</p>
            <p className="text-muted-foreground text-xs tabular-nums">
              {requestPlanTitle(entry)} · {requestDates(entry)} · 项目部 {projectName(entry)}
            </p>
            {(entry.action === "submit" || entry.action === "resubmit") && (
              <details className="text-muted-foreground">
                <summary className="cursor-pointer">当次执行内容</summary>
                <p>
                  {entry.title} · {entry.category} · {entry.cycle}
                </p>
                {entry.description && <p className="whitespace-pre-wrap">方案说明　{entry.description}</p>}
                {!entry.items?.length && <p>未记录执行项</p>}
                {entry.items?.map((item) => (
                  <p key={item.id}>
                    {item.label} · {instruction(item)}
                  </p>
                ))}
              </details>
            )}
            {entry.taskId && <p className="text-xs">工单编号　{entry.taskId}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function RequestDialog(props: Props) {
  const { role, station } = useStation();
  const dialogSteps = useDialogSteps();
  const { source, close, refresh } = props;
  const selected = "status" in source ? source : undefined;
  const detail = useResource<ApprovalRequest>(role, selected ? requestPath(station.id, selected.id) : null);
  if (!selected) return <RequestContent dialogSteps={dialogSteps} key={`${source.id}:${source.version}`} {...props} />;
  if (
    !detail.data ||
    detail.data.version !== selected.version ||
    detail.data.stationId !== station.id ||
    detail.data.id !== selected.id
  ) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent {...dialogSteps}>
          <DialogHeader>
            <DialogTitle tabIndex={-1}>执行前预审</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {station.name} · {requestPlanLabel(selected)}
            </DialogDescription>
          </DialogHeader>
          {detail.data ? (
            <Failure failure={{ message: "申请记录已变化，请重新加载后核对。", conflict: true }} onRefresh={refresh} />
          ) : (
            <Pending {...detail} />
          )}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <RequestContent
      dialogSteps={dialogSteps}
      key={`${selected.id}:${selected.version}`}
      {...props}
      source={detail.data}
    />
  );
}

export function RequestNote({
  formLabel,
  confirm,
  locked,
  note,
  change,
}: {
  formLabel?: string;
  confirm: boolean;
  locked: boolean;
  note: string;
  change: (note: string) => void;
}) {
  const editing = formLabel !== undefined;
  return (
    <div className="space-y-2">
      <Label htmlFor="proposal-note">{formLabel ?? "预审意见（退回必填）"}</Label>
      <Textarea
        form={editing ? "production-proposal" : undefined}
        id="proposal-note"
        required={editing}
        disabled={locked}
        readOnly={confirm}
        className={confirm && !locked ? "text-foreground!" : undefined}
        value={note}
        maxLength={1000}
        onChange={(event) => change(event.target.value)}
      />
    </div>
  );
}

function RequestContent({
  dialogSteps,
  source,
  plans,
  currentProject,
  close,
  refresh,
  saved,
}: Props & { dialogSteps: ReturnType<typeof useDialogSteps> }) {
  const { role, station, month } = useStation();
  const request = "status" in source ? source : undefined;
  const access = request && availableActions(role, station.id, request, plans);
  const editing = access ? access.resubmit : role === "operator" && source.stationId === station.id;
  const [initial] = useState(() => ({
    planId: request ? request.planId || "" : source.id,
    dates: request ? { startDate: request.startDate || "", endDate: request.endDate || "" } : datesFor(month),
  }));
  const [planId, setPlanId] = useState(initial.planId);
  const options = plans.filter(
    (item) =>
      item.stationId === station.id && item.enabled !== false && item.version !== undefined && item.items.length,
  );
  const plan = options.find((item) => item.id === planId);
  const [dates, setDates] = useState<Schedule>(initial.dates);
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  // 新申请按原请求号重试，通过按原版本和意见重试。重送或退回须先重读。
  const [pending, setPending] = useState<PendingRequest>();
  const { busy, failure, execute } = useOperation();
  const blocked = busy || Boolean(failure?.conflict) || pending === "resubmit" || pending === "return";
  const locked = blocked || Boolean(pending);
  const frozen = locked || confirm;
  const invalid = !plan || Boolean(scheduleError(dates, plan.months)) || !trimFormText(note);
  const latest = request?.history?.at(-1);
  const dirty =
    note !== "" ||
    planId !== initial.planId ||
    dates.startDate !== initial.dates.startDate ||
    dates.endDate !== initial.dates.endDate;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty || Boolean(pending),
    pending
      ? "尚未收到预审回执。关闭后将清除当前输入，请先核对最新预审记录，避免重复提交。"
      : "继续操作会丢失本次未提交的预审修改。",
  );
  const notice = busy || pending ? "请先核对预审结果。" : "请先完成或放弃本次预审修改。";
  useScopeChangeNotice(busy || pending || dirty ? notice : undefined, { month: true, navigation: true });

  function send(work: (signal: AbortSignal) => Promise<ApprovalRequest>, submission: PendingRequest) {
    void execute(async (signal) => {
      try {
        const result = await work(signal);
        if (
          result.stationId !== station.id ||
          typeof result.id !== "string" ||
          !result.id.trim() ||
          (request && (result.id !== request.id || result.version !== request.version + 1)) ||
          (typeof submission === "object" && "requestId" in result && result.requestId !== submission.requestId) ||
          (submission === "approve" && (result.status !== "approved" || !result.taskId?.trim()))
        )
          throw new ApiError("预审回执与本次操作不符，请核对本站预审记录。", 502);
        return result;
      } catch (error) {
        if (!signal.aborted && (!(error instanceof ApiError) || error.status === 408 || error.status >= 500))
          setPending(submission);
        throw error;
      }
    }, saved);
  }

  function submit() {
    if (!editing || blocked || invalid || !plan?.version || pending === "approve") return;
    const fields = { planId: plan.id, planVersion: plan.version, ...dates, note };
    if (request) {
      send((signal) => actOnRequest(signal, role, request, { action: "resubmit", ...fields }), "resubmit");
      return;
    }
    const submission = pending ?? { ...fields, requestId: crypto.randomUUID() };
    send((signal) => submitRequest(signal, role, station.id, submission), submission);
  }

  function decide(action: "approve" | "return") {
    if (!request || blocked || !access?.review) return;
    if (action === "approve" ? !access.approve || (!confirm && pending !== "approve") : pending || !trimFormText(note))
      return;
    setConfirm(false);
    send((signal) => actOnRequest(signal, role, request, { action, note }), action);
  }

  const formTitle = request ? "修改计划并重新送审" : "提请执行前预审";
  const detailTitle = access?.review ? "执行前预审" : "执行前预审详情";
  const formNote = request ? "修改说明（必填）" : "申请说明（必填）";
  let submitLabel = request ? "重新送审" : "提请审核";
  if (pending && !request) submitLabel = "重试原申请";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !pending) confirmDiscard(close);
      }}
    >
      <DialogContent
        {...dialogSteps}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy && !pending}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>{editing ? formTitle : detailTitle}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {station.name} · {station.id} ·{" "}
            {request ? `${requestStates[request.status]} · 申请 V${request.version}` : "预审通过后下达任务"}
          </DialogDescription>
        </DialogHeader>
        {(editing || access?.review) && (
          <p className="text-sm [overflow-wrap:anywhere]">本站档案项目部　{currentProject ?? "暂未提供"}</p>
        )}
        {request && (
          <div className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
            <p className="text-muted-foreground">申请编号　{request.id}</p>
            {editing && <h3 className="font-medium">上次送审计划</h3>}
            <PlanItems plan={request} />
            <p className="whitespace-pre-wrap">申请说明　{displayApprovalNote(request.note)}</p>
            {latest?.action === "return" && (
              <p className="rounded-lg bg-red-500/5 p-3 whitespace-pre-wrap text-red-700 dark:text-red-300">
                退回意见　{displayApprovalNote(latest.note)}
              </p>
            )}
            {request.taskId && <p>工单编号　{request.taskId}</p>}
            {access?.outdated && request.status !== "approved" && (
              <p role="alert" className="text-destructive">
                {request.status === "returned"
                  ? "原方案已变更或不可新派，请核对可用方案与执行内容后重送。"
                  : "送审方案已变更或不可新派，不能通过。请由审核员退回后再核对可用方案。"}
              </p>
            )}
          </div>
        )}
        {editing && (
          <form
            id="production-proposal"
            className="min-w-0 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {request && (
              <div className="space-y-2">
                <Label htmlFor="proposal-plan">重送方案</Label>
                <Select value={plan?.id ?? ""} disabled={frozen} onValueChange={setPlanId}>
                  <SelectTrigger
                    id="proposal-plan"
                    className="w-full min-w-0 text-left wrap-anywhere whitespace-normal data-[size=default]:h-auto data-[size=default]:min-h-8 *:data-[slot=select-value]:line-clamp-none"
                  >
                    <SelectValue placeholder="选择本站方案" />
                  </SelectTrigger>
                  <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
                    {options.map((item) => (
                      <SelectItem key={item.id} value={item.id} className="wrap-anywhere whitespace-normal">
                        {item.name} · #{item.id} · V{item.version}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {plan ? (
              <PlanItems plan={plan} />
            ) : (
              !access?.outdated && (
                <p role="alert" className="text-destructive">
                  {request && options.length ? "请选择含执行项的有效方案。" : "当前方案不可用或缺少执行项。"}
                </p>
              )
            )}
            <ScheduleFields value={dates} change={setDates} months={plan?.months} disabled={frozen} />
          </form>
        )}
        {(editing || access?.review) && (
          <RequestNote
            formLabel={editing ? formNote : undefined}
            confirm={confirm}
            locked={locked}
            note={note}
            change={setNote}
          />
        )}
        {request && <RequestHistory request={request} />}
        {busy && access?.review && <p role="status">正在保存预审结果…</p>}
        <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
        {pending && !busy && (
          <p role="alert">
            尚未确认操作结果。
            {!blocked && (request ? "重试将沿用原申请版本和审核意见，不会重复下达。" : "重试将沿用本次申请。")}
            关闭后请先核对最新预审记录。
          </p>
        )}
        <DialogFooter>
          {confirm ? (
            <>
              <p role="status" className="basis-full font-medium">
                向{station.name}下达 1 张工单，项目部按本站档案确定。执行结果仍需审核。
              </p>
              <Button variant="outline" onClick={() => setConfirm(false)}>
                返回核对
              </Button>
              <Button disabled={blocked} onClick={() => decide("approve")}>
                确认通过并下达
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={() => confirmDiscard(pending ? refresh : close)}>
                {pending ? "关闭并刷新" : "关闭"}
              </Button>
              {editing && (
                <Button form="production-proposal" type="submit" disabled={blocked || invalid}>
                  {busy ? "正在提交…" : submitLabel}
                </Button>
              )}
              {access?.review && pending === "approve" && (
                <Button disabled={blocked || !access.approve} onClick={() => decide("approve")}>
                  重试原审核
                </Button>
              )}
              {access?.review && pending !== "approve" && (
                <>
                  <Button variant="outline" disabled={blocked || !trimFormText(note)} onClick={() => decide("return")}>
                    退回修改
                  </Button>
                  <Button disabled={blocked || !access.approve} onClick={() => setConfirm(true)}>
                    通过并下达
                  </Button>
                </>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
