import { useState } from "react";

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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, errorMessage } from "@/lib/api";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import {
  associationChanged,
  checkResult,
  type Draft,
  type Edit,
  initialDraft,
  prepare,
  type Recheck,
  type Submission,
  save,
} from "./actions";
import { OrderList } from "./order-list";
import { actions, findItem, kinds, matches, nextDevice, type Overview, planned, states } from "./records";

export function Choice({
  label,
  value,
  options,
  change,
  disabled,
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <span>{label}</span>
      <Select value={value} onValueChange={change} disabled={disabled}>
        <SelectTrigger aria-label={label} className="w-full min-w-0">
          <SelectValue placeholder={`请选择${label}`} />
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(28rem,90vw)]">
          {options.map(([id, name]) => (
            <SelectItem key={id} value={id} className="[overflow-wrap:anywhere] whitespace-normal">
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Fields({
  edit,
  data,
  draft,
  change,
  disabled,
}: {
  edit: Edit;
  data: Overview;
  draft: Draft;
  change: (v: Partial<Draft>) => void;
  disabled: boolean;
}) {
  const target = edit.action === "register" ? undefined : edit.target;
  const message = edit.action === "telemetry" || edit.action === "receipt" || edit.action === "arrival";
  const next = edit.action === "arrival" ? nextDevice(edit.target) : undefined;
  const quantity = (name: "battery" | "signal" | "progress", label: string) => (
    <label htmlFor={`aerial-${name}`} className="min-w-0 space-y-1">
      {label}（%）
      <Input
        id={`aerial-${name}`}
        value={draft[name]}
        inputMode="numeric"
        onChange={(e) => change({ [name]: e.target.value })}
        placeholder="整数 0–100"
      />
    </label>
  );
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 text-sm">
      {edit.action === "register" && (
        <>
          <label htmlFor="aerial-code" className="space-y-1">
            编码
            <Input
              id="aerial-code"
              value={draft.code}
              onChange={(e) => change({ code: e.target.value })}
              placeholder="如 DEMO-01"
            />
          </label>
          <p className="text-muted-foreground -mt-2 text-xs">
            本站同类唯一，保存为大写。限 32 位英文字母、数字、短横线或下划线，以字母或数字开头。
          </p>
          <label htmlFor="aerial-name" className="space-y-1">
            虚构名称
            <Input
              id="aerial-name"
              value={draft.name}
              onChange={(e) => change({ name: e.target.value })}
              placeholder="1–60 个字符"
            />
          </label>
        </>
      )}
      {(edit.action === "bind" || (edit.action === "register" && edit.kind === "drone")) && (
        <>
          {edit.action === "bind" && (
            <p>
              当前机巢 · {data.nests.find((n) => n.id === edit.target.nestId)?.code}
              。改关联保留读数，已结束任务仍归原机巢。
            </p>
          )}
          <Choice
            label={edit.action === "bind" ? "新机巢" : "关联机巢"}
            value={draft.nestId}
            disabled={disabled}
            change={(nestId) => change({ nestId })}
            options={data.nests.filter((n) => n.id !== target?.nestId).map((n) => [n.id, `${n.code} · ${n.name}`])}
          />
        </>
      )}
      {edit.action === "register" && edit.occurrence && (
        <div className="space-y-1 text-xs">
          <p>
            {edit.occurrence.list.date} · {edit.occurrence.plan.code} V{edit.occurrence.plan.version} ·{" "}
            {edit.occurrence.plan.name}
          </p>
          <p>
            机巢 {findItem(data, "nest", edit.occurrence.plan.nestId)?.code} · 无人机{" "}
            {findItem(data, "drone", edit.occurrence.plan.droneId)?.code} · {edit.occurrence.plan.templateName} V
            {edit.occurrence.plan.templateVersion}
          </p>
          <OrderList devices={edit.occurrence.plan.devices} />
          <p>本期仅可人工登记一次。任务保留以上次序，不会自动执行。</p>
        </div>
      )}
      {edit.action === "register" && edit.kind === "task" && !edit.occurrence && (
        <>
          <Choice
            label="执行无人机"
            value={draft.droneId}
            disabled={disabled}
            change={(droneId) => change({ droneId, nestId: data.drones.find((d) => d.id === droneId)?.nestId ?? "" })}
            options={data.drones.map((d) => [d.id, `${d.code} · ${d.name}`])}
          />
          <p className="text-muted-foreground text-xs">
            关联机巢 · {data.nests.find((n) => n.id === draft.nestId)?.code ?? "随无人机选择"}，登记后任务归属固定。
          </p>
        </>
      )}
      {message && target && (
        <>
          <label htmlFor="aerial-message" className="space-y-1">
            消息号 · 第 {target.sequence + 1} 条回执
            <Input
              id="aerial-message"
              value={draft.messageId}
              onChange={(e) => change({ messageId: e.target.value })}
            />
          </label>
          <p className="text-muted-foreground -mt-2 text-xs">
            本站共用消息号，区分大小写，最多 64 位。相同回执重试请保留原号。
          </p>
        </>
      )}
      {edit.action === "telemetry" && (
        <>
          <Choice
            label="在线状态"
            value={draft.online ? "online" : "offline"}
            options={[
              ["online", "在线"],
              ["offline", "离线"],
            ]}
            change={(v) => change({ online: v === "online" })}
            disabled={disabled}
          />
          {draft.online ? (
            <div className="grid grid-cols-2 gap-3">
              {quantity("battery", "电量")}
              {quantity("signal", "信号")}
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              离线时电量与信号按空值提交，已有低电告警保留至在线电量高于 {data.lowBatteryThreshold}%。
            </p>
          )}
        </>
      )}
      {edit.action === "arrival" && next && (
        <div className="space-y-1 rounded-md border p-3">
          <p>
            本次到点 · 第 {edit.target.visitedDeviceIds.length + 1} / {edit.target.deviceIds.length} 台
          </p>
          <strong>
            {next.id} · {next.name}
          </strong>
          <p>
            {next.type} · {next.model}
          </p>
          <p className="text-muted-foreground text-xs">按登记时的任务快照逐台记录。全部到点后，还需手工登记完成。</p>
        </div>
      )}
      {edit.action === "receipt" && (
        <>
          <Choice
            label="任务状态"
            disabled={disabled}
            value={draft.status}
            options={(["inProgress", "completed", "failed"] as const)
              .filter((s) => {
                if (planned(edit.target)) return s === "failed" || (s === "completed" && !nextDevice(edit.target));
                return s === "completed"
                  ? edit.target.status === "inProgress"
                  : s === "failed" || edit.target.progress < 99;
              })
              .map((s) => [s, states[s]])}
            change={(v) => change({ status: v as Draft["status"] })}
          />
          {draft.status === "completed" ? <p>完成进度 · 100%</p> : quantity("progress", "任务进度")}
          <p className="text-muted-foreground text-xs">
            当前进度 {edit.target.progress}%。
            {planned(edit.target) ? "按任务次序到齐后才能完成。" : "先登记进行中再完成，进度须递增。"}
            失败可保留当前进度，结束后不能继续报送。
          </p>
        </>
      )}
      {edit.action === "review" && (
        <p>
          任务进度 {edit.target.progress}% · {edit.target.note}。复核仅一次，不改变原状态。
        </p>
      )}
      {(edit.action === "receipt" || edit.action === "review" || edit.action === "arrival") && (
        <label htmlFor="aerial-note" className="space-y-1">
          {edit.action === "review" ? "复核说明" : "回执说明"}
          <Input
            id="aerial-note"
            value={draft.note}
            onChange={(e) => change({ note: e.target.value })}
            placeholder="1–200 个字符，仅填虚构说明"
          />
        </label>
      )}
    </fieldset>
  );
}

type Problem = { message: string; blocked?: Submission; conflict?: boolean; checked?: Recheck };
export function Editor({
  edit,
  data: original,
  finish,
}: {
  edit: Edit;
  data: Overview;
  finish: (latest?: Overview) => void;
}) {
  const { station, role, actorId } = useStation();
  const { busy, execute } = useOperation();
  const [initial] = useState(() => initialDraft(edit));
  const [draft, setDraft] = useState(initial);
  const [data, setData] = useState(original);
  const [issue, setIssue] = useState<Problem | undefined>(undefined);
  const { blocked, checked, conflict } = issue ?? {};
  const target = edit.action === "register" ? undefined : edit.target;
  const title =
    edit.action === "register" ? `登记${kinds[edit.kind]}` : { ...actions, arrival: "到点回执" }[edit.action];
  const dirty = draft !== initial || !!blocked;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    blocked ? "关闭将清除待核对输入。请先核对本站历史，关闭不会撤销服务已收到的记录。" : "关闭将丢失本次演练输入。",
  );
  const notice = dirty ? "请先保存或取消航巡演练输入。" : undefined;
  useScopeChangeNotice(busy ? "正在核对航巡记录，请稍候。" : notice, {
    navigation: true,
  });

  function close() {
    if (!busy) confirmDiscard(() => finish(blocked && !checked ? undefined : data));
  }

  function run(request: Submission, checking: boolean) {
    void execute(
      async (signal) => {
        try {
          return checking ? await checkResult(request, signal) : await save(request, signal);
        } catch (error) {
          const status = error instanceof ApiError ? error.status : 0;
          const uncertain = checking || !status || status >= 500 || status === 409;
          return {
            message: errorMessage(error),
            blocked: uncertain ? request : undefined,
            conflict: checking ? conflict : status === 409,
          };
        }
      },
      (result) => {
        if ("message" in result) return setIssue(result);
        const { confirmed, current } = result;
        if (confirmed && current && !conflict) {
          toast.success(`${confirmed.code} · 已核对 V${confirmed.version}`, {
            description:
              current.version > confirmed.version
                ? `当前已更新至 V${current.version}，已显示最新记录。`
                : "已重读本站航巡记录。",
          });
          finish(result.data);
        } else {
          setData(result.data);
          setIssue({
            blocked: request,
            conflict,
            checked: result,
            message:
              "已重读本站记录。" +
              (current ? `${current.code} · V${current.version} · ${states[current.status]}` : "未找到对应记录。") +
              " 请核对输入，未再次提交。",
          });
        }
      },
    );
  }

  function submit() {
    if (busy || blocked) return;
    try {
      const request = prepare(data, { stationId: station.id, role, actorId }, edit, draft);
      setIssue(undefined);
      run(request, false);
    } catch (e) {
      setIssue({ message: errorMessage(e) });
    }
  }
  const occurrence = edit.action === "register" && edit.occurrence;
  const unchanged =
    checked &&
    (occurrence ? !checked.current && !conflict : !target || (checked.current && matches(checked.current, target)));
  const replayable = unchanged && (!!blocked?.body.messageId || occurrence) && !conflict;
  const reselect = associationChanged(data, draft);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {station.name} · 虚构演练
            {target && ` · ${target.code} · ${target.name} · V${target.version} · ${states[target.status]}`}
            。请勿填写真实资料或坐标。
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Fields
            edit={edit}
            data={data}
            draft={draft}
            change={(patch) => {
              setDraft((prev) => ({ ...prev, ...patch }));
              setIssue(undefined);
            }}
            disabled={busy || !!blocked}
          />
          {issue && (
            <p role="alert" className="text-destructive text-sm">
              {issue.message}
              {blocked && !checked && " 请先刷新核对，避免重复提交。"}
              {checked && !unchanged && " 原版本已失效，请返回清单查看历史并按新版本处理。"}
              {reselect && " 无人机的关联已变化，继续编辑时请重新选择无人机。"}
            </p>
          )}
          <DialogFooter className="flex-wrap">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {blocked ? "返回清单" : "取消"}
            </Button>
            {blocked ? (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(blocked, true)}>
                  刷新核对
                </Button>
                {!!replayable && (
                  <Button type="button" disabled={busy} onClick={() => run(blocked, false)}>
                    原样重试
                  </Button>
                )}
                {unchanged && !replayable && (
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (reselect) setDraft({ ...draft, droneId: "", nestId: "" });
                      setIssue(undefined);
                    }}
                  >
                    继续编辑
                  </Button>
                )}
              </>
            ) : (
              <Button type="submit" disabled={busy}>
                {busy ? "正在核对…" : `提交${title}`}
              </Button>
            )}
          </DialogFooter>
        </form>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
