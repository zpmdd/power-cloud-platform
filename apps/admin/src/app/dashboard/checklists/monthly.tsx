import { useId, useRef, useState } from "react";

import { Check, ChevronDown, FilePenLine, TriangleAlert } from "lucide-react";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { monthLabel, timestamp } from "@/lib/power";
import { stripServiceText } from "@/lib/service-text";

import { FileButton } from "../_components/controls";
import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { DepartmentNotice, isReportAvailable, mayFill, newReportReason, useDepartment } from "./department";
import { blankItems, type DraftArchive, reasonError, sameDraftOrigin } from "./draft";
import { DraftRecords, useDraftArchive, useDraftChange, WithdrawalFields, WithdrawButton } from "./draft-panel";
import {
  type Answer,
  type HistoryLink,
  HistoryPanel,
  type Item,
  ItemResult,
  type Match,
  ReviewStage,
  Status,
  useHistory,
} from "./history";
import { matchesReceipt, matchesReport, type Report, sameSavedRecord } from "./report";
import { ReviewPanel, useReview } from "./review-panel";

function useReport(target: Match | { month: string } | null, scope?: string) {
  const { station, role } = useStation();
  const path =
    target && ("reportId" in target ? `reports/${encodeURIComponent(target.reportId)}` : `form?month=${target.month}`);
  const result = useResource<Report>(role, path && stationPath(station.id, `checklists/${path}`), scope);
  if (target && result.data !== undefined && !matchesReport(result.data, station.id, target)) {
    return { ...result, data: undefined, error: "检查表与所选电站、月份或记录不符，或内容不完整，请重新读取。" };
  }
  return result;
}

export function ResultPicker({
  item,
  disabled,
  onValueChange,
}: {
  item: Pick<Item, "category" | "name" | "result">;
  disabled: boolean;
  onValueChange: (result: string) => void;
}) {
  // 只在月检覆盖预设的通用选中色，保留键盘焦点与选中状态的区别。
  const option =
    "w-16 px-1 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground focus-visible:ring-0";
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      value={item.result}
      disabled={disabled}
      aria-label={`${item.category} · ${item.name}的检查结果`}
      onValueChange={onValueChange}
    >
      <ToggleGroupItem
        value="ok"
        className={`${option} data-[state=on]:bg-teal-800! data-[state=on]:text-white! dark:data-[state=on]:bg-teal-300! dark:data-[state=on]:text-teal-950!`}
      >
        {item.result === "ok" && <Check aria-hidden />}
        正常
      </ToggleGroupItem>
      <ToggleGroupItem
        value="issue"
        className={`${option} data-[state=on]:bg-red-800! data-[state=on]:text-white! dark:data-[state=on]:bg-red-300! dark:data-[state=on]:text-red-950!`}
      >
        {item.result === "issue" && <TriangleAlert aria-hidden />}
        异常
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

function TraceNumber({ label, value, version }: { label: string; value: string; version?: number }) {
  return (
    <span className="flex max-w-full min-w-0 flex-wrap items-baseline gap-x-1">
      <span className="whitespace-nowrap">{label}</span>
      <bdi className="max-w-full min-w-0 wrap-anywhere whitespace-normal">{value}</bdi>
      {version !== undefined && <span className="whitespace-nowrap">· V{version}</span>}
    </span>
  );
}

function ItemTrace({ item }: { item: Item }) {
  return (
    <div className="text-muted-foreground mt-1 grid gap-1 text-sm">
      <TraceNumber label="类别编号" value={item.categoryId} version={item.categoryVersion} />
      <TraceNumber label="项目编号" value={item.id} version={item.version} />
    </div>
  );
}

export function Results({ items, detail }: { items: Item[]; detail?: { match?: Match; showTrace: boolean } }) {
  const match = detail?.match;
  const highlighted = new Set(
    items
      .filter(
        (item) =>
          match &&
          (match.itemId ?? match.categoryId ?? match.itemIds) &&
          (!match.itemIds || match.itemIds.includes(item.id)) &&
          (!match.categoryId || item.categoryId === match.categoryId) &&
          (!match.itemId || item.id === match.itemId),
      )
      .map((item) => item.id),
  );
  return (
    <div className="overflow-x-auto">
      <table className={detail ? "data-table max-sm:[&_:is(th,td)]:px-1" : "data-table"}>
        <thead>
          <tr>
            <th>检查项目</th>
            <th>结果</th>
            <th>备注</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={item.id} className={highlighted.has(item.id) ? "bg-(--series-primary)/10" : undefined}>
              <td className={`w-1/2 wrap-anywhere whitespace-normal ${detail ? "min-w-24 sm:min-w-28" : "min-w-40"}`}>
                {detail ? (
                  <>
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      {highlighted.has(item.id) && <span className="font-medium text-(--series-primary)">匹配</span>}
                      <span className="font-medium">
                        {index + 1}. {item.name}
                      </span>
                      <span className="text-muted-foreground">{item.category}</span>
                    </div>
                    {detail.showTrace && <ItemTrace item={item} />}
                  </>
                ) : (
                  <>
                    <div className="text-muted-foreground mb-1 text-xs">{item.category}</div>
                    <span className="font-medium">{item.name}</span>
                  </>
                )}
              </td>
              <td className="w-20">
                <ItemResult result={item.result} />
              </td>
              <td className={`wrap-anywhere whitespace-pre-wrap ${detail ? "min-w-20 sm:min-w-24" : "min-w-24"}`}>
                {item.note || "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportDialog({
  source,
  withdrawal,
  projectId,
  close,
  refresh,
  reviewed,
  saved,
}: {
  source: Match | Report;
  withdrawal?: DraftArchive;
  projectId?: string;
  close: () => void;
  refresh: () => void;
  reviewed: () => void;
  saved: (next: Report) => void;
}) {
  const { role, station } = useStation();
  const detail = useReport("reportId" in source ? source : null);
  const report = "reportId" in source ? detail.data : source;
  const review = useReview(report, "reportId" in source ? source.origin : undefined, reviewed);
  const [editRequested, setEditRequested] = useState(!withdrawal && (!("reportId" in source) || !!source.editDraft));
  const [refilling, setRefilling] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const regular = editRequested && role === "operator" && (report?.status === "pending" || report?.status === "draft");
  const editing = regular || refilling;
  const archive = useDraftArchive(regular || withdrawal ? undefined : report, role);
  const registration = useDepartment(report?.status === "withdrawn" ? report : undefined, role);
  const canRefill =
    role === "operator" &&
    report?.status === "withdrawn" &&
    archive?.view?.draftAction === "refill" &&
    registration.state === "ready" &&
    registration.projectId === archive.view.projectId &&
    "reportId" in source &&
    source.origin &&
    sameDraftOrigin(report, source.origin);
  const draft = useDraftChange(withdrawal ?? (canRefill ? archive.view : undefined), refresh);
  const registrationId = withdrawal?.projectId ?? archive?.view?.projectId ?? projectId;
  const [showTrace, setShowTrace] = useState(false);
  const traceId = useId();
  let title = regular ? "月度检查填报" : "月度检查详情";
  if (withdrawal) title = "撤回整份月检草稿";
  if (refilling) title = "按原月重填";
  const progressLabel = report?.status === "withdrawn" ? "撤前整表" : "整表";
  const [confirmation, setConfirmation] = useState<"submit" | "discard" | null>(null);
  const [changes, setChanges] = useState<Record<string, Answer>>({});
  const formId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const currentItem = useRef<string | null>(null);
  const { busy: saving, failure: saveFailure, execute } = useOperation();
  const busy = saving || draft.busy;
  const failure = saveFailure ?? draft.failure;
  const [unverified, setUnverified] = useState(false);
  const lock = busy || unverified || !!draft.uncertain || Boolean(failure?.conflict);
  const dirty = (editing && Object.keys(changes).length > 0) || !!reason || confirmed;
  let discardMessage = "重新加载将放弃本次尚未保存的检查结果和备注。";
  if (draft.uncertain) discardMessage = "本次草稿操作结果尚未确认。离开将丢失输入和请求号，请先核对。";
  else if (withdrawal) discardMessage = "离开将放弃本次尚未提交的撤回原因。";
  else if (review.uncertain)
    discardMessage = "本次复核结果尚未确认。离开后将丢失输入和请求号，已生效的操作不会撤销。建议先按请求号核对。";
  else if (review.dirty) discardMessage = "离开将放弃尚未提交的月检复核内容。";
  else if (unverified) discardMessage = "重新加载将清除当前输入，请先记下检查结果与备注。重读后核对原月份的填报记录。";
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty || unverified || !!draft.uncertain || review.dirty || review.busy,
    discardMessage,
  );
  let notice: string | undefined;
  if (busy) notice = "正在保存月检记录，请等待处理完成。";
  else if (draft.uncertain) notice = "草稿操作结果未确认，请先按请求号核对。";
  else if (unverified) notice = "月检保存结果未确认，请先重新加载并核对填报记录。";
  else if (dirty) notice = "月检记录有未保存的修改，请先保存或取消填写。";
  useScopeChangeNotice(review.notice ?? notice, { month: true, navigation: true });
  const originals = refilling && report ? blankItems(report.items) : (report?.items ?? []);
  const items = originals.map((item) => ({ ...item, ...changes[item.id] }));
  const filled = items.filter((item) => item.result).length;
  const issues = items.filter((item) => item.result === "issue").length;

  function focusNext(result: "" | "issue") {
    const start = items.findIndex((item) => item.id === currentItem.current);
    for (let offset = 1; offset <= items.length; offset++) {
      const item = items[(start + offset) % items.length];
      if (item.result !== result) continue;
      const field = document.getElementById(`${formId}-${item.id}`);
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center", inline: "nearest" });
      return;
    }
  }

  function change({ id, result, note }: Answer) {
    const original = originals.find((item) => item.id === id);
    if (!original) return;
    setChanges((previous) => {
      if (original.result !== result || original.note !== note) return { ...previous, [id]: { id, result, note } };
      const { [id]: _restored, ...remaining } = previous;
      return remaining;
    });
  }

  function dismiss() {
    if (busy || review.busy) return;
    if (review.dirty || review.failure?.conflict) return confirmDiscard(refresh);
    if (unverified || draft.uncertain || failure?.conflict) return confirmDiscard(refresh);
    if (withdrawal) return confirmDiscard(close);
    if (dirty) setConfirmation("discard");
    else close();
  }

  function write(action: "save" | "submit") {
    if (!report || !regular || lock || report.stationId !== station.id) return;
    const path = report.id ? `checklists/reports/${report.id}` : "checklists/reports";
    const fields = report.id
      ? { version: report.version }
      : { month: report.month, templateVersion: report.templateVersion };
    setConfirmation(null);
    void execute(async (signal) => {
      let received = false;
      try {
        const receipt = await jsonRequest<Report | null>(role, stationPath(station.id, path), signal, {
          method: report.id ? "PUT" : "POST",
          body: { ...fields, action, answers: Object.values(changes) },
        });
        received = true;
        if (!receipt || !matchesReceipt(receipt, report, items, action)) throw new Error("月检回执不符");
        if (report.id) return receipt;
        // 首次保存前还没有单号，按原站月重读，确认新编号属于这张表。
        const current = await jsonRequest<Report | null>(
          role,
          stationPath(station.id, `checklists/form?month=${report.month}`),
          signal,
        );
        if (!current || !matchesReceipt(current, report, items, action) || !sameSavedRecord(receipt, current))
          throw new Error("新建月检记录尚未核实");
        return current;
      } catch (error) {
        const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
        if (!signal.aborted && (received || !rejected)) setUnverified(true);
        throw error;
      }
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
        className="flex max-h-[90dvh] min-w-0 flex-col overflow-y-auto overscroll-contain max-sm:gap-2 sm:max-w-3xl [@media(max-height:42rem)]:gap-2"
        showCloseButton={!busy && !review.busy}
        onOpenAutoFocus={(event) => {
          if (!editing && heading.current) {
            event.preventDefault();
            heading.current.focus();
          }
        }}
      >
        <DialogHeader className="shrink-0 max-sm:pb-2">
          <DialogTitle ref={heading} tabIndex={-1} className="flex flex-wrap items-baseline gap-x-3">
            {title}
            {report && <span className="text-sm font-normal whitespace-nowrap">{monthLabel(report.month)}</span>}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap gap-x-2 text-sm sm:gap-x-3 sm:gap-y-1">
            <span>{station.name}</span>
            {report && (
              <>
                <span>{report.project}</span>
                <span className="flex flex-wrap gap-x-2 whitespace-nowrap">
                  <span>模板 V{report.templateVersion}</span>
                  {report.id && <span>记录 V{report.version}</span>}
                </span>
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {!report && <Pending {...detail} />}
        {report && (
          <>
            <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm tabular-nums sm:gap-x-3">
              <Status value={report.status} />
              <span aria-live="polite">
                {refilling ? "本次重填" : progressLabel}已填 {filled} / {items.length} 项 · 异常 {issues} 项
              </span>
              {editing && (
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={lock || !!confirmation || filled === items.length}
                    onClick={() => focusNext("")}
                  >
                    下一未填项
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={lock || !!confirmation || !issues}
                    onClick={() => focusNext("issue")}
                  >
                    下一异常项
                  </Button>
                </div>
              )}
              {report.submittedAt && (
                <span className="text-muted-foreground">提交于 {timestamp(report.submittedAt)}</span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={editing ? undefined : "ml-auto"}
                aria-expanded={showTrace}
                aria-controls={traceId}
                onClick={() => setShowTrace(!showTrace)}
              >
                核对编号与版本
                <ChevronDown aria-hidden className={showTrace ? "rotate-180" : undefined} />
              </Button>
              {!editing && report.status === "submitted" && (
                <span className="text-muted-foreground basis-full text-balance">模板与结果已锁定，导出当月全表</span>
              )}
            </div>
            <div id={traceId} hidden={!showTrace} className="shrink-0">
              <div className="bg-muted flex flex-wrap gap-x-4 gap-y-1 rounded-md px-3 py-2 text-sm">
                <TraceNumber label="电站编号" value={report.stationId} />
                <TraceNumber label="项目部编号" value={registrationId ?? "未取得"} />
                <TraceNumber label="报告编号" value={report.id ?? "未生成"} />
              </div>
            </div>
            {report.status === "withdrawn" && (
              <p className="text-muted-foreground text-sm">
                {refilling
                  ? "沿用原号和原模板。至少填一项结果或备注，保存后生成新草稿，未保存仍为已撤回。"
                  : "撤回前的答案与备注只读，本站及项目部仍占用该月。"}
              </p>
            )}
            {editing ? (
              <div className="min-w-0 shrink-0 divide-y border-t px-1 sm:[@media(min-height:42rem)]:min-h-24 sm:[@media(min-height:42rem)]:shrink sm:[@media(min-height:42rem)]:overflow-y-auto">
                {items.map((item, index) => (
                  <fieldset
                    key={item.id}
                    id={`${formId}-${item.id}`}
                    tabIndex={-1}
                    aria-label={`第 ${index + 1} 项 · ${item.category} · ${item.name}`}
                    className="focus-within:bg-muted/50 focus:ring-ring min-w-0 space-y-2 rounded-md px-1 py-2 focus:ring-2 focus:ring-inset sm:px-2 sm:py-3"
                    onFocusCapture={() => {
                      currentItem.current = item.id;
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex min-w-0 flex-1 basis-52 flex-wrap items-baseline gap-x-2 wrap-anywhere sm:block">
                        <p className="text-muted-foreground text-sm sm:mb-1">{item.category}</p>
                        <p className="font-medium">
                          {index + 1}. {item.name}
                        </p>
                      </div>
                      <ResultPicker
                        item={item}
                        disabled={lock || !!confirmation}
                        onValueChange={(result) => change({ ...item, result })}
                      />
                    </div>
                    <Textarea
                      rows={1}
                      maxLength={300}
                      disabled={lock || !!confirmation}
                      value={item.note}
                      aria-label={`${item.category} · ${item.name}的备注`}
                      placeholder="备注（选填）"
                      className="min-h-9 text-sm"
                      onChange={(event) => change({ ...item, note: event.target.value })}
                    />
                    {showTrace && <ItemTrace item={item} />}
                  </fieldset>
                ))}
              </div>
            ) : (
              <div className="min-w-0 shrink-0">
                <Results items={items} detail={{ match: "reportId" in source ? source : undefined, showTrace }} />
              </div>
            )}
            {withdrawal && (
              <WithdrawalFields
                reason={reason}
                change={setReason}
                confirmed={confirmed}
                confirm={setConfirmed}
                disabled={lock}
              />
            )}
            {!editing && archive?.view && <DraftRecords view={archive.view} />}
            {archive?.error && <p className="text-muted-foreground text-sm">{archive.error}</p>}
            {report.status === "withdrawn" && registration.state === "error" && (
              <p role="alert">{registration.message}</p>
            )}
            {report.status === "submitted" && (
              <ReviewPanel role={role} report={report} review={review} refresh={() => confirmDiscard(refresh)} />
            )}
            <Failure
              failure={
                unverified
                  ? {
                      message: `${monthLabel(report.month)}的保存结果未确认。请重新加载，在填报记录中核对 V${report.version + 1} 的结果与备注，避免重复提交。`,
                      conflict: true,
                    }
                  : failure
              }
              onRefresh={confirmation ? undefined : () => confirmDiscard(refresh)}
            />
            {draft.uncertain && (
              <div role="status" className="flex flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere]">
                请求号 {draft.uncertain.requestId}
                <Button variant="outline" disabled={busy} onClick={() => draft.run()}>
                  只读核对本次结果
                </Button>
              </div>
            )}
            <DialogFooter>
              {confirmation ? (
                <>
                  <p role="status" className="w-full">
                    {confirmation === "discard"
                      ? "本次修改尚未保存，确认放弃吗？"
                      : `${monthLabel(report.month)}共 ${items.length} 项，异常 ${issues} 项。提交后不能修改。`}
                  </p>
                  <Button variant="outline" onClick={() => setConfirmation(null)}>
                    返回填写
                  </Button>
                  {confirmation === "discard" ? (
                    <Button variant="destructive" onClick={close}>
                      放弃修改
                    </Button>
                  ) : (
                    <Button disabled={lock} onClick={() => write("submit")}>
                      确认提交
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Button variant="outline" disabled={busy || review.busy} onClick={dismiss}>
                    {editing || withdrawal ? "取消" : "关闭"}
                  </Button>
                  {report.status === "submitted" && <SnapshotExport report={report} />}
                  {withdrawal && (
                    <Button
                      variant="destructive"
                      disabled={lock || !confirmed || !!reasonError(reason)}
                      onClick={() => draft.run({ action: "withdraw", reason, confirmWithdraw: true })}
                    >
                      确认撤回草稿
                    </Button>
                  )}
                  {canRefill && !refilling && (
                    <Button
                      onClick={() => {
                        heading.current?.focus();
                        setRefilling(true);
                      }}
                    >
                      按原月空白重填
                    </Button>
                  )}
                  {refilling && (
                    <Button
                      disabled={lock || !canRefill || !items.some((item) => item.result || stripServiceText(item.note))}
                      onClick={() => draft.run({ action: "refill", answers: Object.values(changes) })}
                    >
                      保存重填草稿
                    </Button>
                  )}
                  {!withdrawal && !editing && report.status === "draft" && role === "operator" && (
                    <Button
                      onClick={() => {
                        heading.current?.focus();
                        setEditRequested(true);
                      }}
                    >
                      继续填报
                    </Button>
                  )}
                  {regular && (
                    <>
                      <Button variant="secondary" disabled={lock} onClick={() => write("save")}>
                        保存草稿
                      </Button>
                      <Button disabled={lock || filled !== items.length} onClick={() => setConfirmation("submit")}>
                        {busy ? "处理中…" : "提交"}
                      </Button>
                    </>
                  )}
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}

function SnapshotExport({ report }: { report: Report }) {
  const { station } = useStation();
  if (!report.id || report.status !== "submitted") return null;
  return (
    <FileButton
      key={report.id}
      path={stationPath(station.id, `checklists/reports/${report.id}/export`)}
      filename={`${station.id}-checklists-${report.month}.csv`}
    />
  );
}

export function Monthly({
  scope,
  manage,
  initial,
  listFirst,
}: {
  scope: string;
  manage: () => void;
  initial?: HistoryLink;
  listFirst: boolean;
}) {
  const { role, month } = useStation();
  const key = `${scope}-${month}`;
  const [selection, setSelection] = useState<{ key: string; source?: Report | Match; withdrawal?: DraftArchive }>({
    key,
  });
  if (selection.key !== key) setSelection({ key });
  const { source } = selection;
  function setSource(next?: Report | Match, withdrawal?: DraftArchive) {
    setSelection({ key, source: next, withdrawal });
  }
  const form = useReport({ month }, key);
  const history = useHistory(key, initial);
  // 空字符串表示已切到按年、尚未输入，不能退回页首月份新增。
  const [year, setYear] = useState<string | undefined>(undefined);
  const current = form.data;
  const department = useDepartment(current, role);
  const progress = current && isReportAvailable(current.status, department);

  // 列表查询不改变页首填报月。新增前按所查月份读取本站模板及项目部占用状态。
  const annual = year !== undefined || !!history.filters.year;
  const chooseMonth = "新增月检须先查询具体月份。";
  const targetMonth = annual ? undefined : (history.filters.month ?? month);
  const otherMonth = role === "operator" && !!targetMonth && targetMonth !== month;
  const otherForm = useReport(otherMonth ? { month: targetMonth } : null, key);
  const otherDepartment = useDepartment(otherForm.data, role);
  const targetForm = otherMonth ? otherForm : form;
  const targetDepartment = otherMonth ? otherDepartment : department;
  const headerDepartment = source?.month === month ? department : undefined;
  const dialogDepartment = source?.month === targetMonth ? targetDepartment : headerDepartment;
  const detailLabel = current?.review ? "查看详情与复核" : "查看详情";

  function startReport() {
    if (!targetMonth) return { reason: chooseMonth };
    const report = targetForm.data;
    if (!report) return { month: targetMonth, reason: targetForm.error ?? "正在读取检查表…" };
    const reason = newReportReason(report, targetDepartment, history.filters.project);
    return {
      month: targetMonth,
      reason,
      withdraw:
        report.status === "draft" && targetDepartment.state === "ready" && !targetDepartment.blocked
          ? {
              report,
              button: (
                <WithdrawButton
                  report={report}
                  projectId={targetDepartment.projectId}
                  open={(view) => setSource(view.current, view)}
                />
              ),
            }
          : undefined,
      open: !reason && mayFill(report, role, targetDepartment) ? () => setSource(report) : undefined,
    };
  }

  function reviewed() {
    form.reload();
    if (otherMonth) otherForm.reload();
    history.reload();
  }

  function refresh() {
    setSource();
    reviewed();
  }

  function saved(next: Report) {
    setSource(undefined);
    if (next.month === month) form.replace(next);
    else if (otherMonth && next.month === targetMonth) otherForm.replace(next);
    history.reload();
    toast.success(monthLabel(next.month) + (next.status === "draft" ? "草稿已保存" : "检查记录已提交"));
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="panel overflow-hidden">
        {!current && <Pending {...form} />}
        {current && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 @xl:px-5">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="panel-title">{monthLabel(month)}检查表</h2>
                  {progress && <Status value={current.status} />}
                  {current.status === "submitted" && <ReviewStage review={current.review} />}
                </div>
                <p className="text-muted-foreground text-sm wrap-anywhere">
                  {current.project} · {current.id ? "模板快照" : "当前模板"} V{current.templateVersion}
                  {current.updatedAt && (
                    <>
                      {" "}
                      · 记录 V{current.version} · 更新于 {timestamp(current.updatedAt)}
                    </>
                  )}
                </p>
                <DepartmentNotice check={department} refresh={reviewed} />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {progress && current.total > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs tabular-nums">
                      {current.status === "withdrawn" && "撤前"}已填 {current.filled} / {current.total} 项 · 异常{" "}
                      {current.issues} 项
                    </p>
                    <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                      <div
                        className="h-full rounded-full bg-(--series-secondary)"
                        style={{ width: `${(current.filled / current.total) * 100}%` }}
                      />
                    </div>
                  </div>
                )}
                <SnapshotExport report={current} />
                {(current.status === "submitted" || current.status === "withdrawn") && current.id && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (current.id)
                        setSource({ reportId: current.id, month, origin: { ...current, id: current.id } });
                    }}
                  >
                    {current.status === "withdrawn" ? "查看撤回记录" : detailLabel}
                  </Button>
                )}
                {mayFill(current, role, department) &&
                  (annual && !current.id ? (
                    <span className="text-muted-foreground text-xs">{chooseMonth}</span>
                  ) : (
                    <Button onClick={() => setSource(current)}>
                      <FilePenLine />
                      {current.id ? "继续填报" : "开始填报"}
                    </Button>
                  ))}
              </div>
            </div>
            {current.total ? (
              <Results items={current.items} />
            ) : (
              <Empty>
                本站还没有可填报的检查项。
                <Button variant="outline" onClick={manage}>
                  查看检查项
                </Button>
              </Empty>
            )}
            {progress && (current.status === "withdrawn" || !current.id) && current.total > 0 && (
              <p className="text-muted-foreground border-t px-4 py-3 text-sm">
                {current.status === "withdrawn"
                  ? "撤回前整表 · 原号与该月登记保留"
                  : "首次保存后固定本月检查项及类别。"}
              </p>
            )}
          </>
        )}
      </section>

      <HistoryPanel
        history={history}
        open={setSource}
        initial={initial}
        listFirst={listFirst}
        yearInput={listFirst ? { value: year, change: setYear } : undefined}
        start={role === "operator" ? startReport() : undefined}
        refresh={reviewed}
      />
      {source && (
        <ReportDialog
          source={source}
          withdrawal={selection.withdrawal}
          projectId={
            selection.withdrawal?.projectId ??
            (dialogDepartment?.state === "ready" ? dialogDepartment.projectId : undefined)
          }
          close={() => setSource()}
          refresh={refresh}
          reviewed={reviewed}
          saved={saved}
        />
      )}
    </div>
  );
}
