import { type FormEvent, useState } from "react";

import { PencilLine } from "lucide-react";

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
import { jsonRequest, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import {
  accidentOptions,
  actionLabels,
  type Detail,
  type EventSnapshot,
  eventTypes,
  type IncidentDetail,
  type Kind,
  mutation,
  type ToolDetail,
  toolStatuses,
} from "./records";
import { CheckDue, EventStatus } from "./status";
import { loanActions, loanStates } from "./tool-loan";
import { MaterialInputs, readMaterials, ToolMaterials } from "./tool-materials";

function Choice({
  label,
  name,
  options,
  initial,
  required = true,
}: {
  label: string;
  name: string;
  options: Record<string, string>;
  initial?: string;
  required?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <Select required={required} name={name} defaultValue={initial}>
        <SelectTrigger id={name} className="w-full">
          <SelectValue placeholder={`请选择${label}`} />
        </SelectTrigger>
        <SelectContent position="popper">
          {Object.entries(options).map(([value, text]) => (
            <SelectItem key={value} value={value}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Project({ project }: { project: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor="project">项目部</Label>
      <Input id="project" name="project" defaultValue={project} maxLength={80} required />
    </div>
  );
}

function EventEditor({ project, event }: { project: string; event?: IncidentDetail }) {
  const [occurredAt, setOccurredAt] = useState(() =>
    event ? event.occurredAt.slice(0, 19) : timestamp(new Date().toISOString()).slice(0, 16).replace(" ", "T"),
  );
  return (
    <>
      {event && (
        <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
          <p>
            事件编号 {event.id} · 登记于 {timestamp(event.history[0].at)}
          </p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            本地演示仅允许在流转前更正。更正前后资料和原因将保留，原导入回执不变。周月报按更正后的发生日统计。
          </p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Project project={event?.project ?? project} />
        <Choice name="type" label="事件类型" options={eventTypes} initial={event?.type} />
        <Choice
          name="accidentType"
          required={false}
          label="事故类别（自述，选填）"
          options={accidentOptions}
          initial={event?.accidentType ?? "unrecorded"}
        />
        <p className="text-muted-foreground self-end text-xs leading-relaxed">
          仅供本机虚构自述，不作事故认定。请与事件类型分别填写。无资料时保留“未登记”。
        </p>
      </div>
      <div className="space-y-2">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="occurredAt">发生时间（东八区）</Label>
            <Input
              type="datetime-local"
              id="occurredAt"
              name="occurredAt"
              min="1000-01-01T00:00"
              step={1}
              value={occurredAt}
              onChange={(e) => setOccurredAt(e.target.value)}
              required
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="foundAt">发现时间（可选）</Label>
            <Input
              type="datetime-local"
              id="foundAt"
              name="foundAt"
              aria-describedby="foundAt-hint"
              min={occurredAt || "1000-01-01T00:00"}
              step={1}
              defaultValue={event?.foundAt?.slice(0, 19)}
            />
          </div>
        </div>
        <p id="foundAt-hint" className="text-muted-foreground text-xs">
          发现时间也按东八区填写，不能早于发生时间或晚于当前时间。
          {event?.foundAt ? "清空后将标为未知。" : "未知时留空。"}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="description">事件描述</Label>
        <Textarea
          id="description"
          name="description"
          defaultValue={event?.description}
          placeholder="填写虚构事件的发生情况"
          required
          maxLength={1000}
        />
      </div>
      {event && (
        <div className="space-y-2">
          <Label htmlFor="reason">更正原因（必填）</Label>
          <Textarea id="reason" name="reason" required maxLength={1000} placeholder="说明哪些资料有误及更正依据" />
        </div>
      )}
    </>
  );
}

function Snapshot({ label, data }: { label: string; data: EventSnapshot }) {
  return (
    <div className="bg-muted/50 space-y-1 rounded-md p-2 [overflow-wrap:anywhere]">
      <p className="font-medium">
        {label} · V{data.version} · {eventTypes[data.type]} · {data.project}
      </p>
      <p>事故类别（自述） · {accidentOptions[data.accidentType ?? "unrecorded"]}</p>
      <p className="whitespace-pre-wrap">{data.description}</p>
      <p className="text-muted-foreground text-xs tabular-nums">
        发生 {timestamp(data.occurredAt)} · 发现 {data.foundAt ? timestamp(data.foundAt) : "未知"}
      </p>
    </div>
  );
}

function EventTracking({ event }: { event: IncidentDetail }) {
  const choices = Object.fromEntries(event.actions.map((action) => [action, actionLabels[action]]));
  return (
    <>
      <div className="bg-muted/50 space-y-2 rounded-lg p-3 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2">
          <EventStatus status={event.status} />
          <span className="font-medium">
            {eventTypes[event.type]} · {event.project}
          </span>
        </div>
        <p className="text-muted-foreground text-xs">
          事件编号 {event.id} · 登记于 {timestamp(event.history[0].at)}
        </p>
        <p>事故类别（自述） · {accidentOptions[event.accidentType ?? "unrecorded"]}</p>
        <p className="whitespace-pre-wrap">{event.description}</p>
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
          <span>发生时间 {timestamp(event.occurredAt)}</span>
          <span>发现时间 {event.foundAt ? timestamp(event.foundAt) : "未知"}</span>
          {event.completedAt && <span>完成时间 {timestamp(event.completedAt)}</span>}
          <span>东八区</span>
        </div>
      </div>
      {event.actions.length > 0 && (
        <>
          <Choice
            name="action"
            label="处理环节"
            options={choices}
            initial={event.actions.length === 1 ? event.actions[0] : undefined}
          />
          <div className="space-y-2">
            <Label htmlFor="note">处理记录</Label>
            <Textarea id="note" name="note" required maxLength={1000} placeholder="记录本环节的情况或复核意见" />
          </div>
        </>
      )}
      <section className="space-y-2">
        <h3 className="font-medium">跟踪记录</h3>
        <ol className="max-h-60 divide-y overflow-y-auto rounded-lg border px-3">
          {event.history
            .slice()
            .reverse()
            .map((step) => (
              <li key={step.version} className="space-y-1 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="font-medium">
                    V{step.version} · {actionLabels[step.action]}
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {roles[step.role].name} · {timestamp(step.at)}
                  </span>
                </div>
                <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">
                  {step.action === "correct" && "更正原因 · "}
                  {step.note}
                </p>
                {step.action === "correct" && (
                  <details className="space-y-2">
                    <summary className="cursor-pointer text-sm text-(--series-primary)">查看更正前后资料</summary>
                    <Snapshot label="更正前" data={step.before} />
                    <Snapshot label="更正后" data={step.after} />
                  </details>
                )}
              </li>
            ))}
        </ol>
      </section>
    </>
  );
}

function ToolEditor({ project, tool }: { project: string; tool?: ToolDetail }) {
  const fields = [
    ["name", "名称", true],
    ["code", "编号", true],
    ["model", "规格型号", false],
    ["serialNumber", "出厂编号", false],
    ["location", "存放位置", false],
  ] as const;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Project project={tool?.project ?? project} />
        <Choice name="status" label="台账状态" options={toolStatuses} initial={tool?.status ?? "stored"} />
        {fields.map(([name, label, required]) => (
          <div className="space-y-2" key={name}>
            <Label htmlFor={name}>
              {label}
              {!required && "（选填）"}
            </Label>
            <Input
              id={name}
              name={name}
              maxLength={name === "code" ? 40 : 80}
              defaultValue={tool?.[name]}
              required={required}
            />
          </div>
        ))}
        <div className="space-y-2">
          <Label htmlFor="cycleMonths">检验周期（月）</Label>
          <Input
            id="cycleMonths"
            name="cycleMonths"
            type="number"
            min={1}
            max={120}
            step={1}
            required
            defaultValue={tool?.cycleMonths}
            placeholder="1 至 120"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="lastCheckDate">最后一次校验日期（选填）</Label>
          <Input
            id="lastCheckDate"
            name="lastCheckDate"
            type="date"
            min="1000-01-01"
            defaultValue={tool?.lastCheckDate ?? ""}
          />
        </div>
        <p className="text-muted-foreground self-end text-xs leading-relaxed">
          保存后按自然月计算下次日期。留空则标记为未登记，过往版本仍可查询。
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="remarks">备注（选填）</Label>
        <Textarea id="remarks" name="remarks" maxLength={1000} defaultValue={tool?.remarks} />
      </div>
      <MaterialInputs />
    </>
  );
}

export function ToolProfile({ tool }: { tool: ToolDetail }) {
  const grid = "grid grid-cols-1 gap-3 @sm:grid-cols-2 @lg:grid-cols-3";
  function field(label: string, value: string | number | null) {
    return (
      <div className="min-w-0 space-y-1 last:col-span-full">
        <dt className="text-muted-foreground text-xs">{label}</dt>
        <dd className="tabular-nums">{value ? value : "—"}</dd>
      </div>
    );
  }
  return (
    <>
      <div className="bg-muted/50 @container space-y-3 rounded-lg p-3 wrap-anywhere">
        <dl aria-label="工器具基本信息" className={grid}>
          {field("项目部", tool.project)}
          {field("名称", tool.name)}
          {field("编号", tool.code)}
          {field("规格型号", tool.model)}
          {field("检验周期（月）", tool.cycleMonths)}
          {field("出厂编号", tool.serialNumber)}
          {field("存放位置", tool.location)}
        </dl>
        <dl aria-label="台账与校验状态" className={`${grid} border-t pt-3`}>
          {field("台账状态", toolStatuses[tool.status])}
          {field("最后一次校验日期", tool.lastCheckDate)}
          {field("下次校验日期", tool.nextCheckDate)}
          <div className="col-span-full">
            <dt className="sr-only">到期提示</dt>
            <dd>
              <CheckDue tool={tool} />
            </dd>
          </div>
          {tool.loan && (
            <div className="col-span-full space-y-1">
              <dt className="text-muted-foreground text-xs">领用演练</dt>
              <dd>
                {loanStates[tool.loan.state]}
                {tool.loan.state === "blocked" && ` · ${tool.loan.reason}`}
                {tool.loan.state === "borrowed" && ` · ${tool.loan.borrower} · ${timestamp(tool.loan.borrowedAt)}`}
              </dd>
            </div>
          )}
        </dl>
      </div>
      <ToolMaterials tool={tool} />
      <section className="space-y-2">
        <h3 className="font-medium">校验日期与台账版本</h3>
        <div className="max-h-56 divide-y overflow-y-auto rounded-lg border px-3">
          {tool.history
            .slice()
            .reverse()
            .map((item) => (
              <details key={item.version} className="space-y-2 py-3 [overflow-wrap:anywhere]">
                <summary className="cursor-pointer tabular-nums">
                  V{item.version} · {item.movement && `${loanActions[item.movement.action]} · `}
                  {item.cycleMonths} 个月 ·{" "}
                  {item.lastCheckDate ? `${item.lastCheckDate} → ${item.nextCheckDate}` : "未登记校验日期"}
                </summary>
                <p className="text-muted-foreground text-xs">
                  {roles[item.role].name} · {timestamp(item.at)}
                </p>
                {item.movement && (
                  <p className="whitespace-pre-wrap">
                    领用人 {item.movement.borrower} · 领用记录号 {item.movement.loanId}
                    {item.movement.note && ` · ${item.movement.note}`}
                  </p>
                )}
                <p>
                  {item.code} · {item.name} · {toolStatuses[item.status]}
                </p>
                <p>
                  {item.project} · {item.location || "未填位置"}
                </p>
                <p>
                  型号 {item.model || "—"} · 出厂编号 {item.serialNumber || "—"}
                </p>
                {item.remarks && <p className="whitespace-pre-wrap">{item.remarks}</p>}
              </details>
            ))}
        </div>
      </section>
    </>
  );
}

type DialogProps = {
  kind: Kind;
  id?: string;
  startEditing?: boolean;
  onCloseAutoFocus?: (event: Event) => void;
  project: string;
  close: () => void;
  saved: (record: Detail) => void;
  refresh: () => void;
};

export function RecordDialog({
  kind,
  id,
  startEditing = false,
  onCloseAutoFocus,
  project,
  close,
  saved,
  refresh,
}: DialogProps) {
  const { station, role } = useStation();
  const [requestedEdit, setEditing] = useState(startEditing);
  const [dirty, setDirty] = useState(false);
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty);
  const notice = dirty ? "有未保存的输入，请先核对当前记录。" : undefined;
  useScopeChangeNotice(busy ? "正在保存记录，请稍候。" : notice, { navigation: true });
  const detail = useResource<Detail>(
    role,
    id ? stationPath(station.id, `equipment/${kind}/${encodeURIComponent(id)}`) : null,
  );
  const mismatch =
    detail.data &&
    (detail.data.stationId !== station.id ||
      detail.data.id !== id ||
      ("description" in detail.data &&
        (detail.data.history[0]?.action !== "report" || detail.data.history.length !== detail.data.version)));
  const record = mismatch ? undefined : detail.data;
  const event = record && "description" in record ? record : undefined;
  const tool = record && "code" in record ? record : undefined;
  const canEditTool = role === "operator" && !!tool;
  const canCorrect =
    role === "operator" &&
    event?.status === "reported" &&
    event.actions.includes("analyze") &&
    event.history.every((step, index) => step.action === (index ? "correct" : "report"));
  const editing = requestedEdit && (canEditTool || canCorrect);
  const canSave = editing ? canEditTool || canCorrect : (!id && role === "operator") || Boolean(event?.actions.length);
  const disabled = busy || !!failure?.conflict;
  const saveLabel = editing && event ? "保存更正" : "保存记录";
  let title = kind === "events" ? "登记不安全事件" : "新增安全工器具";
  if (id) title = kind === "events" ? "事件详情与跟踪" : "查看工器具";
  if (editing) title = kind === "events" ? "更正事件基本资料" : "维护工器具台账";

  function dismiss() {
    if (!busy) confirmDiscard(close);
  }

  function edit() {
    confirmDiscard(() => {
      setDirty(false);
      setEditing(true);
    });
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canSave || disabled) return;
    const form = new FormData(e.currentTarget);
    void execute(async (signal) => {
      const materials = kind === "tools" ? await readMaterials(form) : {};
      const { path, change } = mutation(kind, form, record, editing);
      Object.assign(change.body, materials);
      return jsonRequest<Detail>(role, stationPath(station.id, path), signal, change);
    }, saved);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-2xl"
        showCloseButton={!busy}
        onCloseAutoFocus={tool && !requestedEdit ? onCloseAutoFocus : undefined}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {station.name} · {roles[role].name}
            {record && ` · V${record.version}`}
            {record && !canSave && !canEditTool && " · 只读"}
          </DialogDescription>
        </DialogHeader>
        {id && !record ? (
          <Pending
            error={mismatch ? "记录的站点、编号或版本历史不一致，请重试。" : detail.error}
            reload={detail.reload}
          />
        ) : (
          <form onChange={() => setDirty(true)} onSubmit={submit} className="min-w-0 space-y-4">
            <fieldset disabled={disabled} className="min-w-0 space-y-4">
              {kind === "events" && (!id || (editing && canCorrect)) && <EventEditor project={project} event={event} />}
              {event && requestedEdit && !canCorrect && (
                <p role="status" className="text-muted-foreground text-sm">
                  当前事件已不可更正，请核对处理进度。
                </p>
              )}
              {event && !editing && <EventTracking event={event} />}
              {kind === "tools" && (!id || editing) && <ToolEditor project={project} tool={tool} />}
              {tool && !editing && <ToolProfile tool={tool} />}
            </fieldset>
            <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
                {canSave ? "取消" : "关闭"}
              </Button>
              {(canEditTool || canCorrect) && !editing && (
                <Button type="button" variant={canCorrect ? "outline" : "default"} disabled={disabled} onClick={edit}>
                  <PencilLine />
                  {canCorrect ? "更正资料" : "维护台账"}
                </Button>
              )}
              {canSave && (
                <Button type="submit" disabled={disabled}>
                  {busy ? "正在保存…" : saveLabel}
                </Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
