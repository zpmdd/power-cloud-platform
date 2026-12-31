import { type RefObject, useState } from "react";

import { Plus, Send } from "lucide-react";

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
import { useOperation } from "@/hooks/use-resource";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useDialogSteps } from "./dialog-focus";
import { prepareSubmission, type Submission } from "./new-plan-approval";
import { approvalHint, NewPlanConfirmation } from "./new-plan-confirmation";
import { planTextFields, validatePlanText } from "./plan-text";
import type { ApprovalRequest } from "./preapproval";
import {
  datesFor,
  type Item,
  type Plan,
  savePlan,
  scheduleError,
  supportsDescriptions,
  validSchedule,
  type WorkTask,
} from "./production";
import { ScheduleFields } from "./schedule-fields";
import { saveWorkTask } from "./work-tasks";

const allMonths = Array.from({ length: 12 }, (_, i) => i + 1);
const types = { text: "文本", integer: "整数", choice: "单选" };

export function draft(item: Item) {
  return {
    id: item.id,
    type: item.type,
    label: item.label,
    min: item.type === "integer" ? String(item.min) : "0",
    max: item.type === "integer" ? String(item.max) : "",
    options: item.type === "choice" ? item.options.join("\n") : "",
  };
}

type Draft = ReturnType<typeof draft>;

export function readDraft(row: Draft): Item | string {
  const base = { id: row.id, label: trimFormText(row.label) };
  if (!base.label) return "请填写执行项名称。";
  if (row.type === "text") return { ...base, type: "text" };
  if (row.type === "integer") {
    const min = Number(row.min);
    const max = Number(row.max);
    if (![row.min, row.max].every((v) => /^\d+$/.test(v) && Number.isSafeInteger(Number(v))) || min > max) {
      return "请填写非负整数上下限，上限不得小于下限。";
    }
    return { ...base, type: "integer", min, max };
  }
  const options = row.options.split("\n").map(trimFormText).filter(Boolean);
  if (!options.length || new Set(options).size !== options.length || options.some((value) => value.length > 1000)) {
    return "请每行填写一个选项，内容不可重复，每项最多 1,000 字。";
  }
  return { ...base, type: "choice", options };
}

export function focusRemainingItem(button: HTMLButtonElement, addButton?: HTMLButtonElement | null) {
  const row = button.closest("fieldset");
  const name = "input[data-item-name]:enabled";
  const target =
    row?.nextElementSibling?.querySelector<HTMLInputElement>(name) ??
    row?.previousElementSibling?.querySelector<HTMLInputElement>(name) ??
    addButton;
  if (!target) return;
  // 移除按钮卸载前先交接焦点，等邻行上移后只滚动仍有焦点的控件。
  target.focus({ preventScroll: true });
  target.ownerDocument.defaultView?.requestAnimationFrame(() => {
    if (target.ownerDocument.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

export function ItemEditor({
  row,
  position,
  change,
  remove,
  addButton,
  disabled,
}: {
  row: Draft;
  position: number;
  change: (patch: Partial<Draft>) => void;
  remove?: () => void;
  addButton?: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
}) {
  const name = `第 ${position} 个执行项`;
  const parsed = readDraft(row);
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2 border-t py-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
        <span className="text-muted-foreground text-sm tabular-nums">{position}</span>
        <Input
          data-item-name=""
          required
          className="col-span-2 sm:col-span-1"
          aria-label={`${name}名称`}
          maxLength={1000}
          value={row.label}
          placeholder="执行项名称"
          onChange={(event) => change({ label: event.target.value })}
        />
        <Select
          value={row.type}
          disabled={disabled}
          onValueChange={(value) => {
            if (value === "text" || value === "integer" || value === "choice") change({ type: value });
          }}
        >
          <SelectTrigger className="col-start-2 w-full sm:col-start-auto sm:w-auto" aria-label={`${name}类型`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {Object.entries(types).map(([value, text]) => (
              <SelectItem key={value} value={value}>
                {text}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!remove || disabled}
          aria-label={`移除${name}`}
          onClick={(event) => {
            if (!remove) return;
            focusRemainingItem(event.currentTarget, addButton?.current);
            remove();
          }}
        >
          移除
        </Button>
      </div>
      {row.type === "integer" && (
        <div className="grid grid-cols-2 gap-3">
          <Label className="grid min-w-0 gap-2">
            下限
            <Input
              inputMode="numeric"
              required
              aria-label={`${name}下限`}
              value={row.min}
              onChange={(event) => change({ min: event.target.value })}
            />
          </Label>
          <Label className="grid min-w-0 gap-2">
            上限
            <Input
              inputMode="numeric"
              required
              aria-label={`${name}上限`}
              value={row.max}
              onChange={(event) => change({ max: event.target.value })}
            />
          </Label>
        </div>
      )}
      {row.type === "choice" && (
        <Label className="grid min-w-0 gap-2">
          选项（每行一项）
          <Textarea
            required
            aria-label={`${name}选项`}
            value={row.options}
            onChange={(event) => change({ options: event.target.value })}
          />
        </Label>
      )}
      {typeof parsed === "string" && row.label && <p className="text-destructive text-sm">{parsed}</p>}
    </fieldset>
  );
}

type Approval = { project: string; saved: (request: ApprovalRequest) => void };
type Props = { plans: Plan[]; close: () => void; refresh: () => void } & (
  | { plan?: Plan; saved: (plan: Plan, taskId?: string) => void; approval?: never; task?: "new" | "main" | WorkTask }
  | { plan?: never; saved?: never; approval: Approval; task?: never }
);

export function NewPlanApprovalButton({ plans, refresh, ...approval }: Approval & Pick<Props, "plans" | "refresh">) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <Send />
        新建方案并送审
      </Button>
      {open && (
        <PlanEditor
          plans={plans}
          close={close}
          refresh={() => {
            close();
            refresh();
          }}
          approval={{
            project: approval.project,
            saved: (request) => {
              close();
              approval.saved(request);
            },
          }}
        />
      )}
    </>
  );
}

export function PlanEditor(props: Props) {
  const { role, station } = useStation();
  const { plan } = props;
  if (role !== "operator" || (plan && plan.stationId !== station.id)) return null;
  return <PlanForm key={JSON.stringify([station.id, plan?.id, plan?.version])} {...props} />;
}

export function PlanRecordNumber({ id, label }: { id: string; label?: string }) {
  const number = <span className="min-w-0 text-balance break-all select-all">{id}</span>;
  if (!label) return number;
  return (
    <span className="flex min-w-0 items-baseline gap-x-2">
      <span className="whitespace-nowrap">{label}</span>
      {number}
    </span>
  );
}

function PlanForm({ plan, plans, close, refresh, saved, approval, task }: Props) {
  const { role, station, month } = useStation();
  const { busy, failure, execute } = useOperation();
  const dialogSteps = useDialogSteps();
  const selected = typeof task === "object" ? task : undefined;
  const source = task === "new" ? undefined : (selected ?? plan);
  const [initial] = useState(() => ({
    values: {
      name: plan?.name ?? "",
      title: source?.title ?? "",
      category: source?.category ?? "",
      cycle: source?.cycle ?? "逐月",
    },
    description: plan?.description ?? "",
    months: source?.months ?? allMonths,
    rows: source ? source.items.map(draft) : [draft({ id: "item1", type: "text", label: "" })],
    dates: datesFor(month),
  }));
  const [values, setValues] = useState(initial.values);
  const { cleaned, errors } = validatePlanText(values);
  const [description, setDescription] = useState(initial.description);
  const descriptionLength = Array.from(description).length;
  const descriptions = !task && supportsDescriptions(plans);
  const [months, setMonths] = useState(initial.months);
  const [rows, setRows] = useState(initial.rows);
  const [reason, setReason] = useState("");
  const [dates, setDates] = useState(initial.dates);
  const [note, setNote] = useState("");
  const [proposal, setProposal] = useState<Submission>();
  const [rejection, setRejection] = useState("");
  // 比较原始输入，尚未填完的执行项也要保留。撤销回初始值后可直接关闭。
  const dirty =
    reason !== "" ||
    note !== "" ||
    dates.startDate !== initial.dates.startDate ||
    dates.endDate !== initial.dates.endDate ||
    description !== initial.description ||
    planTextFields.some(([key]) => values[key] !== initial.values[key]) ||
    months.length !== initial.months.length ||
    months.some((month) => !initial.months.includes(month)) ||
    JSON.stringify(rows) !== JSON.stringify(initial.rows);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    approval ? "继续操作会丢失尚未送审的方案和首单计划。" : "继续操作会丢失尚未保存的生产方案修改。",
  );
  useScopeChangeNotice(busy || dirty ? "请先完成生产方案编辑或放弃修改。" : undefined, {
    month: true,
    navigation: true,
  });
  const duplicate = plans.some((row) => row.id !== plan?.id && row.name === cleaned.name);
  const items = rows.map(readDraft).filter((value): value is Item => typeof value !== "string");
  const blocked = busy || Boolean(failure?.conflict);
  const valid =
    !blocked &&
    !duplicate &&
    descriptionLength <= 300 &&
    months.length &&
    items.length &&
    items.length === rows.length &&
    planTextFields.every(([key]) => cleaned[key] && !errors[key]) &&
    (!approval || (validSchedule(dates) && !scheduleError(dates, months) && trimFormText(note))) &&
    (!plan || trimFormText(reason));

  if (approval && proposal) {
    return (
      <NewPlanConfirmation
        dialogSteps={dialogSteps}
        input={proposal}
        refresh={refresh}
        saved={approval.saved}
        edit={(message) => {
          setProposal(undefined);
          setRejection(message ?? "");
        }}
      />
    );
  }

  const createTitle = approval ? "新建方案并送审" : "新增生产方案";
  let editTitle = "编辑生产方案";
  if (task === "new") editTitle = "新增工作任务";
  else if (task === "main") editTitle = "修改主任务";
  else if (selected) editTitle = "修改工作任务";
  const planHint = plan ? "保存后生成新版本，已下达工单不变。" : "保存方案不会下达工单。";
  const saveLabel = task ? "保存任务" : "保存方案";
  const submitLabel = approval ? "核对送审内容" : saveLabel;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) confirmDiscard(close);
      }}
    >
      <DialogContent
        {...dialogSteps}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>{plan ? `${editTitle} · V${plan.version}` : createTitle}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-balance">{station.name}</span>
            <span className="text-pretty">{approval ? approvalHint : planHint}</span>
            {selected && <PlanRecordNumber label="任务编号" id={selected.id} />}
          </DialogDescription>
        </DialogHeader>
        {rejection && (
          <p role="alert" className="text-destructive text-sm">
            未能保存并送审。{rejection}
          </p>
        )}
        <form
          id="production-template"
          className="min-w-0 space-y-4"
          onChange={() => setRejection("")}
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || role !== "operator") return;
            const changed = descriptions && trimFormText(description) !== (plan?.description ?? "");
            const fields = { ...cleaned, months, items, ...(changed && { description: trimFormText(description) }) };
            if (approval) {
              setProposal(prepareSubmission(approval.project, fields, dates, note));
              return;
            }
            if (plan && task && task !== "main") {
              void execute(
                (signal) => saveWorkTask(signal, role, plan, fields, reason, selected?.id),
                (result) => saved(result.plan, result.taskId),
              );
              return;
            }
            void execute((signal) => savePlan(signal, role, station.id, fields, plan, reason), saved);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {planTextFields.map(([key, label]) => {
              const Control = key === "title" ? Textarea : Input;
              const error = errors[key] ?? (key === "name" && duplicate ? "本站已有同名方案，请更换名称。" : "");
              return (
                <div
                  className={
                    key === "name" || key === "title" ? "col-span-full min-w-0 space-y-2" : "min-w-0 space-y-2"
                  }
                  key={key}
                >
                  <Label htmlFor={`production-plan-${key}`}>{label}</Label>
                  <Control
                    required
                    id={`production-plan-${key}`}
                    aria-invalid={!!error}
                    aria-describedby={error ? `production-plan-${key}-error` : undefined}
                    value={values[key]}
                    disabled={blocked || (!!task && key === "name")}
                    onChange={(event) => setValues({ ...values, [key]: event.target.value })}
                  />
                  {error && (
                    <p id={`production-plan-${key}-error`} role="alert" className="text-destructive text-sm">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {descriptions && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="production-description">方案说明（选填）</Label>
                <span id="description-length" className="text-muted-foreground text-xs tabular-nums">
                  {descriptionLength} / 300 字
                </span>
              </div>
              <Textarea
                id="production-description"
                aria-describedby="description-length"
                aria-invalid={descriptionLength > 300}
                disabled={blocked}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
              {descriptionLength > 300 && (
                <p role="alert" className="text-destructive text-sm">
                  方案说明最多 300 字，请缩短后保存。
                </p>
              )}
            </div>
          )}
          <fieldset disabled={blocked} className="min-w-0 space-y-2">
            <legend className="w-full">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">允许开始的月份</span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={blocked}
                  onClick={() => setMonths(months.length === 12 ? [] : allMonths)}
                >
                  {months.length === 12 ? "清空月份" : "全年全选"}
                </Button>
              </span>
            </legend>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))] gap-1.5 sm:grid-cols-6">
              {allMonths.map((month) => {
                const chosen = months.includes(month);
                return (
                  <Button
                    type="button"
                    key={month}
                    size="sm"
                    variant={chosen ? "default" : "outline"}
                    aria-pressed={chosen}
                    onClick={() =>
                      setMonths(chosen ? months.filter((v) => v !== month) : [...months, month].sort((a, b) => a - b))
                    }
                  >
                    {month} 月
                  </Button>
                );
              })}
            </div>
            {!months.length && <span className="text-destructive text-sm">至少选择一个月份</span>}
          </fieldset>
          <div>
            <h3 className="mb-2 font-medium">工作任务执行项</h3>
            {rows.map((row, index) => (
              <ItemEditor
                key={row.id}
                row={row}
                position={index + 1}
                disabled={blocked}
                change={(patch) => setRows(rows.map((other) => (other.id === row.id ? { ...other, ...patch } : other)))}
                remove={rows.length > 1 ? () => setRows(rows.filter((other) => other.id !== row.id)) : undefined}
              />
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={blocked}
              onClick={() => setRows([...rows, draft({ id: crypto.randomUUID(), label: "", type: "text" })])}
            >
              <Plus />
              添加执行项
            </Button>
          </div>
          {approval && (
            <fieldset className="bg-muted/40 min-w-0 space-y-3 rounded-lg p-3">
              <h3 className="text-sm font-medium [overflow-wrap:anywhere]">
                首单计划 · {station.id} · {approval.project}
              </h3>
              <ScheduleFields value={dates} change={setDates} months={months} disabled={blocked} />
              <div className="space-y-2">
                <Label htmlFor="new-plan-note">申请说明（必填）</Label>
                <Textarea
                  id="new-plan-note"
                  required
                  maxLength={1000}
                  value={note}
                  disabled={blocked}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            </fieldset>
          )}
          {plan && (
            <div className="space-y-2">
              <Label htmlFor="production-plan-reason">修改原因（必填）</Label>
              <Textarea
                id="production-plan-reason"
                required
                maxLength={1000}
                value={reason}
                disabled={blocked}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          )}
          <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => confirmDiscard(close)}>
            取消
          </Button>
          <Button type="submit" form="production-template" disabled={!valid}>
            {busy ? "正在保存…" : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
