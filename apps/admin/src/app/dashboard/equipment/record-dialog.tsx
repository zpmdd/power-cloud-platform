import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import { Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { RowInfo } from "../organization/list-tools";
import {
  accidentOptions,
  actionLabels,
  activeToolStatuses,
  type Detail,
  type EventSnapshot,
  eventTypes,
  type Incident,
  type IncidentDetail,
  inspectable,
  inspectionReceipt,
  type Kind,
  matchesToolVersion,
  mutation,
  retirementBlock,
  retirementReceipt,
  retirementRemarks,
  type Tool,
  type ToolDetail,
  toolStatuses,
} from "./records";
import { CheckDue, EventStatus } from "./status";
import { loanActions, loanStates, validLoan } from "./tool-loan";
import { InspectionEditor, MaterialInputs, readMaterials, ToolMaterials } from "./tool-materials";

const fieldLayout = "grid min-w-0 grid-cols-1 items-center gap-y-2 sm:row-span-2 sm:grid-rows-subgrid";

function Choice({
  label,
  name,
  options,
  initial,
  required = true,
  className = fieldLayout,
}: {
  label: string;
  name: string;
  options: Record<string, string>;
  initial?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <Label htmlFor={name}>{label}</Label>
      <Select required={required} name={name} defaultValue={initial}>
        <SelectTrigger id={name} className="w-full">
          <SelectValue placeholder="请选择" />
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
    <div className={fieldLayout}>
      <Label htmlFor="project">项目部</Label>
      <Input id="project" name="project" defaultValue={project} maxLength={80} required />
    </div>
  );
}

export function EventEditor({ project, event }: { project: string; event?: IncidentDetail }) {
  const [occurredAt, setOccurredAt] = useState(() =>
    event ? event.occurredAt.slice(0, 19) : timestamp(new Date().toISOString()).slice(0, 16).replace(" ", "T"),
  );
  return (
    <>
      {event && (
        <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
          <p>
            事件编号 {event.id} · V{event.version} · 登记于 {timestamp(event.history[0].at)} · 发生月{" "}
            {event.occurredAt.slice(0, 7)}
            {occurredAt && occurredAt.slice(0, 7) !== event.occurredAt.slice(0, 7) && ` → ${occurredAt.slice(0, 7)}`}
          </p>
          <p className="text-muted-foreground text-sm leading-relaxed">
            仅限流转前更正，保留原资料、原因与导入回执。周月报按更正后的发生日统计。
          </p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-[1fr_0.8fr_1.2fr]">
        <Project project={event?.project ?? project} />
        <Choice name="type" label="事件类型" options={eventTypes} initial={event?.type} />
        <Choice
          name="accidentType"
          required={false}
          label="事故类别（自述，选填）"
          options={accidentOptions}
          initial={event?.accidentType ?? "unrecorded"}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className={fieldLayout}>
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
        <div className={fieldLayout}>
          <div className="flex items-center">
            <Label htmlFor="foundAt">发现时间（选填）</Label>
            <RowInfo label="事件填报口径" icon={<Info aria-hidden />}>
              <p>发现时间限发生时至今（东八区）。{event?.foundAt && "清空后将标为未知。"}</p>
              <p>事故类别为自述，不作事故认定。</p>
            </RowInfo>
          </div>
          <Input
            type="datetime-local"
            id="foundAt"
            name="foundAt"
            min={occurredAt || "1000-01-01T00:00"}
            step={1}
            defaultValue={event?.foundAt?.slice(0, 19)}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="description">事件描述</Label>
        <Textarea id="description" name="description" defaultValue={event?.description} required maxLength={1000} />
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

export function initialAnalysisNotice(event: Pick<Incident, "status" | "actions">) {
  if (event.status === "reported" && event.actions.length === 1 && event.actions[0] === "analyze") {
    return { label: actionLabels.analyze, hint: "记录初步分析后，不能再更正基本资料。" };
  }
}

export function EventTracking({ event, retention = false }: { event: IncidentDetail; retention?: boolean }) {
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
        {retention && <p className="whitespace-pre-wrap">原登记说明 · {event.history[0].note}</p>}
        {(!retention || event.description !== event.history[0].note) && (
          <p className="whitespace-pre-wrap">
            {retention && "当前说明 · "}
            {event.description}
          </p>
        )}
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
          <span>发生时间 {timestamp(event.occurredAt)}</span>
          <span>发现时间 {event.foundAt ? timestamp(event.foundAt) : "未知"}</span>
          {event.completedAt && <span>完成时间 {timestamp(event.completedAt)}</span>}
          <span>东八区</span>
        </div>
      </div>
      {retention && (
        <p className="text-muted-foreground text-sm leading-relaxed">
          发生月 {event.occurredAt.slice(0, 7)} · 保留原号、状态和更正前后记录，原导入回执不变。
        </p>
      )}
      {!retention && event.actions.length > 0 && (
        <>
          <Choice
            name="action"
            className="min-w-0 space-y-2"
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
        <ol className="divide-y rounded-lg border px-3">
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

function ToolEditor({ project, tool, retire }: { project: string; tool?: ToolDetail; retire: (tool: Tool) => void }) {
  const blocked = tool && retirementBlock(tool);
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
        <Choice
          name="status"
          label="台账状态"
          options={tool && tool.status !== "retired" ? activeToolStatuses : toolStatuses}
          initial={tool?.status ?? "stored"}
        />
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
          <Label htmlFor="cycleMonths">检验周期（自然月）</Label>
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
          {tool?.lastCheckDate && <p className="text-muted-foreground text-sm">清空后标为未登记，保留历史版本。</p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="remarks">备注（选填）</Label>
          <Textarea id="remarks" name="remarks" maxLength={1000} defaultValue={tool?.remarks} />
        </div>
      </div>
      <MaterialInputs />
      {tool &&
        (blocked ? (
          <p className="text-muted-foreground text-sm">报废 · {blocked}</p>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="h-auto max-w-full py-1.5 wrap-anywhere whitespace-normal"
            onClick={() => retire(tool)}
          >
            报废 {tool.code}（单独确认）
          </Button>
        ))}
    </>
  );
}

export function RetirementPreview({ tool }: { tool: Tool }) {
  return (
    <div className="bg-muted/50 space-y-2 rounded-lg p-3 text-sm wrap-anywhere">
      <p>
        {tool.project} · {tool.name} · 编号 {tool.code} · V{tool.version}
      </p>
      <p className="font-medium">台账状态 · {toolStatuses[tool.status]} → 报废</p>
      <p>报废后不能再领用。保留原编号、校验资料、台账版本和领还记录。</p>
      <p className="whitespace-pre-wrap">原备注 · {tool.remarks || "无"}</p>
    </div>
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
        <div className="divide-y rounded-lg border px-3">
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
  retention?: Incident;
  inspection?: Tool;
  retirement?: Tool;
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
  retention,
  inspection,
  retirement: initialRetirement,
  onCloseAutoFocus,
  project,
  close,
  saved,
  refresh,
}: DialogProps) {
  const { station, role } = useStation();
  const heading = useRef<HTMLHeadingElement>(null);
  const analysisHintId = useId();
  const [requestedEdit, setEditing] = useState(startEditing || !!inspection);
  const [retirement, setRetirement] = useState(initialRetirement);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [dirty, setDirty] = useState<boolean>(false);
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
      (!!retention && (retention.stationId !== station.id || retention.id !== id || !("description" in detail.data))) ||
      ("description" in detail.data &&
        (detail.data.history[0]?.action !== "report" || detail.data.history.length !== detail.data.version)));
  const record = mismatch ? undefined : detail.data;
  const event = record && "description" in record ? record : undefined;
  const tool = record && "code" in record ? record : undefined;
  const canEditTool = role === "operator" && !!tool;
  const changed = retention && event && retention.version !== event.version;
  const canCorrect =
    role === "operator" &&
    !changed &&
    event?.status === "reported" &&
    event.completedAt === null &&
    event.actions.includes("analyze") &&
    event.history.every((step, index) => step.action === (index ? "correct" : "report"));
  const editing = requestedEdit && (canEditTool || canCorrect);
  const target = inspection ?? retirement;
  let targetIssue: string | undefined;
  if (target) {
    if (kind !== "tools" || !editing || !tool || !matchesToolVersion(target, tool)) {
      targetIssue = "台账或版本与所选记录未能核对，请重新加载。";
    } else if (inspection && !inspectable(tool)) {
      targetIssue = "当前台账不可登记检验，请重新加载。";
    } else if (retirement) {
      targetIssue =
        tool.loan && validLoan(tool, tool.loan.asOf)
          ? retirementBlock(tool)
          : "台账或领用状态与所选记录未能核对，请重新加载。";
    }
  }
  const remarks = retirement && tool ? retirementRemarks(tool, reason) : "";
  const length = Array.from(remarks).length;
  const canSave =
    !targetIssue && (editing || (!id && role === "operator") || (!retention && Boolean(event?.actions.length)));
  const disabled = busy || !!failure?.conflict;
  const saveDisabled = disabled || (!!retirement && (!confirmed || !reason.trim() || length > 1000));
  const analysis = event && !editing && !retention ? initialAnalysisNotice(event) : undefined;
  let saveLabel = editing && event ? "保存更正" : (analysis?.label ?? "保存记录");
  let title = kind === "events" ? "登记不安全事件" : "新增安全工器具";
  if (id) title = kind === "events" ? "事件详情与跟踪" : "查看工器具";
  if (retention) title = "事件留存";
  if (editing) title = kind === "events" ? "更正事件基本资料" : "维护工器具台账";
  if (retirement) {
    title = "维护工器具台账 · 报废确认";
    saveLabel = "确认报废并保存记录";
  }
  if (inspection) {
    title = "登记检验";
    saveLabel = "保存检验记录";
  }

  useEffect(() => {
    if (editing || retirement) heading.current?.focus();
  }, [editing, retirement]);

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
    if (!canSave || saveDisabled) return;
    const form = retirement ? new FormData() : new FormData(e.currentTarget);
    if (retirement) {
      form.set("status", "retired");
      form.set("remarks", remarks);
    }
    void execute(async (signal) => {
      const materials = kind === "tools" && !retirement ? await readMaterials(form, !!inspection) : {};
      const { path, change } = mutation(kind, form, record, editing);
      Object.assign(change.body, materials);
      const url = stationPath(station.id, path);
      if (!target) return jsonRequest<Detail>(role, url, signal, change);
      try {
        const result = await jsonRequest<Detail>(role, url, signal, change);
        if (
          tool &&
          (inspection ? inspectionReceipt(tool, change.body, result) : retirementReceipt(tool, remarks, result))
        )
          return result;
      } catch (error) {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
      }
      throw new ApiError(
        `${inspection ? "检验登记" : "报废"}结果未核清，请勿重复提交。请重新加载并核对原编号的台账版本。`,
        409,
      );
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
        className="sm:max-w-2xl"
        aria-describedby={undefined}
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          if (id && heading.current) {
            event.preventDefault();
            heading.current.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {title}
            {record && !canSave && !canEditTool && !canCorrect && " · 只读"}
          </DialogTitle>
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
              {event && (requestedEdit || retention) && !canCorrect && (
                <p role="status" className="text-muted-foreground text-sm">
                  {changed ? "事件版本已更新，请关闭并刷新清单后重新选择。" : "当前事件已不可更正，请核对处理进度。"}
                </p>
              )}
              {event && !editing && <EventTracking event={event} retention={!!retention} />}
              {editing && tool && !target && (
                <p className="text-sm wrap-anywhere">
                  原编号 {tool.code} · V{tool.version}
                </p>
              )}
              {kind === "tools" && !target && (!id || editing) && (
                <ToolEditor
                  project={project}
                  tool={tool}
                  retire={(item) =>
                    confirmDiscard(() => {
                      setDirty(false);
                      setRetirement(item);
                    })
                  }
                />
              )}
              {target && targetIssue && (
                <Failure
                  failure={{ message: `${target.code} · ${targetIssue}`, conflict: true }}
                  onRefresh={() => confirmDiscard(refresh)}
                />
              )}
              {inspection && !targetIssue && tool && <InspectionEditor tool={tool} />}
              {retirement && !targetIssue && (
                <>
                  <RetirementPreview tool={retirement} />
                  <div className="space-y-2">
                    <Label htmlFor="retirementReason">报废原因（必填）</Label>
                    <Textarea
                      id="retirementReason"
                      required
                      value={reason}
                      aria-describedby="retirementHint"
                      onChange={(event) => {
                        setReason(event.target.value);
                        setConfirmed(false);
                      }}
                    />
                    <p id="retirementHint" className="text-muted-foreground text-sm">
                      原因将追加到本版备注，合计 {length}/1000 字。{length > 1000 && "请缩短原因，原备注不会截断。"}
                    </p>
                  </div>
                  <label className="flex items-start gap-2 text-sm wrap-anywhere">
                    <input
                      type="checkbox"
                      required
                      checked={confirmed}
                      disabled={!reason.trim() || length > 1000}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    我已核对编号 {retirement.code} 和原因，确认仅报废这一件工器具。
                  </label>
                </>
              )}
              {tool && !editing && !target && <ToolProfile tool={tool} />}
            </fieldset>
            <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
            <DialogFooter>
              {analysis && (
                <p id={analysisHintId} className="basis-full font-medium">
                  {analysis.hint}
                </p>
              )}
              <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
                {canSave ? "取消" : "关闭"}
              </Button>
              {(canEditTool || canCorrect) && !editing && (
                <Button type="button" variant={canCorrect ? "outline" : "default"} disabled={disabled} onClick={edit}>
                  {canCorrect ? "更正资料" : "维护台账"}
                </Button>
              )}
              {canSave && (
                <Button type="submit" disabled={saveDisabled} aria-describedby={analysis ? analysisHintId : undefined}>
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
