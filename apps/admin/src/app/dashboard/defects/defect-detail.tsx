import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Archive, Clock, CornerUpLeft, History, NotebookPen, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { requireCurrentActor } from "@/lib/api";
import { number, type Role } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { OrderCategoryReference } from "./category-dialog";
import { CurrentDuration } from "./current-duration";
import { DefectPhotoPicker, type StepImage } from "./defect-photos";
import { lossText, Timeline } from "./defect-timeline";
import {
  type Action,
  canProposeLoss,
  categoryLabel,
  changeDefect,
  type Defect,
  type OrderDetail as Detail,
  detailPath,
  elapsedText,
  levels,
  lossForReview,
  type ManagedCategory,
  parseLossInput,
  permission,
  powerText,
  timeText,
} from "./defects";
import { firstRecovery } from "./elapsed";
import { StatusLabel } from "./fields";
import { emptyResult, HistoricalResultFields, progressExtract } from "./historical-result";
import { SurveyEvidence } from "./survey-evidence";
import { WithdrawnRecord } from "./withdrawal-record";
import { WorkSummary } from "./work-summary";

export { Timeline };

const outcomes = {
  start: "已记录开始处理时间",
  progress: "处理进展已保存",
  submit: "消缺结果已提交审核",
  return: "已退回，等待运行员补充",
  archive: "缺陷已归档",
};

export function LossInput({
  role,
  item,
  value,
  onChange,
  disabled,
}: {
  role: Role;
  item: Defect;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  if (!canProposeLoss(role, item)) return null;
  const invalid = parseLossInput(value) === null;
  return (
    <div className="space-y-2">
      <Label htmlFor="defect-loss">补报损失电量（选填，kWh）</Label>
      <Input
        id="defect-loss"
        inputMode="numeric"
        className="max-w-sm"
        value={value}
        disabled={disabled}
        placeholder="未知请留空，无损失填 0"
        aria-invalid={invalid}
        aria-describedby="defect-loss-help"
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid ? (
        <p id="defect-loss-help" role="alert" className="text-destructive text-sm">
          请输入 0 至 1,000,000,000 的整数。
        </p>
      ) : (
        <p id="defect-loss-help" className="text-muted-foreground text-sm leading-relaxed">
          随处理结果提交，确认归档前不计入演示月报。
        </p>
      )}
    </div>
  );
}

export function ArchiveDescription({ item }: { item: Detail }) {
  return (
    <DialogDescription className="[overflow-wrap:anywhere]">
      {item.deviceName} · {item.categoryName} · #{item.id}。本次恢复时刻 {timeText(item.recoveredAt)}
      。归档后保留全部记录，无法再退回。
    </DialogDescription>
  );
}

export function ArchiveActions({
  amount,
  cancel,
  confirm,
}: {
  amount?: number;
  cancel: () => void;
  confirm: (value?: number) => void;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <>
      {amount !== undefined && (
        <Label className="flex items-start gap-2 leading-relaxed">
          <input
            type="checkbox"
            className="accent-primary mt-1 size-4 shrink-0"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          我已核对本次补报的损失电量为 {number(amount)} kWh，确认归档后采用此值。
        </Label>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={cancel}>
          取消
        </Button>
        <Button disabled={amount !== undefined && !checked} onClick={() => confirm(checked ? amount : undefined)}>
          确认归档
        </Button>
      </DialogFooter>
    </>
  );
}

// The action stays in memory only while this work order is being edited.
export function useEditGuard() {
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<(() => void) | undefined>(undefined);
  function request(action: () => void) {
    if (saving) return;
    if (dirty) setPending(() => action);
    else action();
  }
  return { saving, setSaving, setDirty, pending, setPending, request };
}

type DiscardMode = "progress" | "all";
type DiscardFocus = { dialog: EventTarget | null; item: Detail; target: HTMLElement | DiscardMode | null };

export function restoreDiscardFocus(
  event: Event,
  target: DiscardFocus["target"],
  note: HTMLTextAreaElement | null,
  recordProgress: HTMLButtonElement | null,
) {
  if (typeof target !== "string") return restoreButtonFocus(target, event);
  // 确认后原按钮已卸载，等确认窗退出再取重新出现的“记录进展”。
  event.preventDefault();
  resumeTaskFocus(target === "progress" ? recordProgress : note);
}

export function resumeProgressFocus(
  request: RefObject<boolean>,
  open: boolean,
  field: HTMLTextAreaElement | null,
  button: HTMLButtonElement | null,
) {
  if (!request.current) return;
  request.current = false;
  resumeTaskFocus(open ? field : button);
}

function Processing({
  item,
  update,
  refresh,
  guard,
}: {
  item: Detail;
  update: (item: Detail) => void;
  refresh: () => void;
  guard: ReturnType<typeof useEditGuard>;
}) {
  const { role, actorId } = useStation();
  // 切站、换身份或换单会卸载办理区，保存进展则就地换版。旧按钮回调均须失效。
  const openItem = useRef<Detail | null>(null);
  useLayoutEffect(() => {
    openItem.current = item;
    return () => {
      openItem.current = null;
    };
  }, [item]);
  const access = permission(role, item.status);
  const submitting = access === "submit";
  const [note, setNote] = useState(submitting ? item.result : "");
  const [progress, setProgress] = useState<string | null>(null);
  const [original, setOriginal] = useState(emptyResult);
  const [progressPhotos, setProgressPhotos] = useState<StepImage[]>([]);
  const [resultPhotos, setResultPhotos] = useState<StepImage[]>([]);
  const [preparingProgress, setPreparingProgress] = useState(false);
  const [preparingResult, setPreparingResult] = useState(false);
  const [discard, setDiscard] = useState<DiscardMode | null>(null);
  const discardFocus = useRef<DiscardFocus | null>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const recordProgress = useRef<HTMLButtonElement>(null);
  const progressField = useRef<HTMLTextAreaElement>(null);
  const focusOnToggle = useRef(false);
  const progressOpen = progress !== null;
  useLayoutEffect(() => {
    resumeProgressFocus(focusOnToggle, progressOpen, progressField.current, recordProgress.current);
  }, [progressOpen]);
  const discardProgress = discard === "progress";
  const [recoveredAt, setRecoveredAt] = useState("");
  const [loss, setLoss] = useState("");
  const proposal = parseLossInput(loss);
  const review = lossForReview(item);
  const [confirming, setConfirming] = useState(false);
  const { busy, failure, execute } = useOperation();
  const saving = busy || preparingProgress || preparingResult;
  const blocked = saving || Boolean(failure?.conflict);
  const progressNote = progress?.trim() ?? "";
  const extract = progressExtract(original);
  const entry = extract.historicalResult ?? extract.departmentMark;
  const missingSource = !!entry && !entry.sourceNote;
  const hasProgress = Boolean(progressNote || progressPhotos.length || entry);
  const hasDraft =
    hasProgress || Boolean(resultPhotos.length || recoveredAt || loss || note !== (submitting ? item.result : ""));
  const draftNotice = submitting
    ? "当前工单还有未保存的内容，请先保存或放弃草稿。"
    : "当前工单还有未提交的审核意见，请先完成审核或放弃草稿。";
  const notice = saving ? "正在准备附图或保存工单，请稍候。" : draftNotice;
  useScopeChangeNotice(saving || hasDraft ? notice : undefined, {
    month: true,
    navigation: true,
  });
  const { setSaving, setDirty, setPending } = guard;
  useEffect(() => {
    setSaving(saving);
    setDirty(hasDraft);
  }, [saving, hasDraft, setSaving, setDirty]);
  useEffect(
    () => () => {
      setSaving(false);
      setDirty(false);
      setPending(undefined);
    },
    [setSaving, setDirty, setPending],
  );
  const returned = item.status === "returned" && item.history.findLast((event) => event.action === "return");
  const previous = returned && item.history.findLast((event) => event.action === "submit");
  const earliest = firstRecovery(item.discoveredAt);
  const recoveryMin = earliest === null ? undefined : new Date(earliest + 8 * 3_600_000).toISOString().slice(0, 19);
  const earlyRecovery = Boolean(
    recoveredAt && item.discoveredAt != null && (earliest === null || Date.parse(`${recoveredAt}+08:00`) < earliest),
  );
  const discardMessage = submitting
    ? "将清除本单未保存的文字、历史资料、恢复时刻、补报电量和选图。"
    : "继续操作将清除当前工单未提交的审核意见。";

  function clearProgress() {
    setProgress(null);
    setOriginal(emptyResult);
    setProgressPhotos([]);
  }

  function toggleProgress() {
    if (progressOpen && hasProgress) return setDiscard("progress");
    focusOnToggle.current = true;
    if (progressOpen) clearProgress();
    else setProgress("");
  }

  function cancelDiscard() {
    setDiscard(null);
    setPending(undefined);
  }

  function discardDraft() {
    if (guard.pending) discardFocus.current = null;
    else if (discardFocus.current) discardFocus.current.target = discard;
    clearProgress();
    if (!discardProgress) {
      setNote(submitting ? item.result : "");
      setRecoveredAt("");
      setLoss("");
      setResultPhotos([]);
      guard.pending?.();
    }
    cancelDiscard();
  }

  function perform(action: Action, content = note, confirmLostKwh?: number) {
    if (openItem.current !== item) return;
    if (blocked || access !== (action === "return" || action === "archive" ? "review" : "submit")) return;
    if (action === "start" && item.startedAt) return;
    if (action === "progress" && missingSource) return;
    if (action === "submit" && (earlyRecovery || hasProgress || proposal === null)) return;
    if (action !== "archive" && action !== "start" && !content.trim()) return;
    setConfirming(false);
    const photos: Partial<Record<Action, StepImage[]>> = { progress: progressPhotos, submit: resultPhotos };
    const proposedLostKwh = action === "submit" ? (proposal ?? undefined) : undefined;
    void execute(
      (signal) => {
        return changeDefect(role, item, signal, action, content, recoveredAt, photos[action], {
          actorId,
          proposedLostKwh,
          confirmLostKwh,
          ...(action === "progress" ? extract : {}),
        }).then((saved) => {
          requireCurrentActor({ stationId: item.stationId, role, actorId }, signal);
          return saved;
        });
      },
      (updated) => {
        if (openItem.current !== item) return;
        toast.success(outcomes[action], { description: `${item.deviceName} · ${item.categoryName}` });
        if (action === "progress") clearProgress();
        if (action === "start" || action === "progress") update(updated);
        else refresh();
      },
    );
  }

  return (
    <div className="space-y-4 border-b p-4 text-sm @xl:px-5">
      {returned && (
        <div className="space-y-1 rounded-lg bg-red-500/5 p-3 text-red-700 dark:text-red-300">
          <p className="flex items-center gap-2 font-medium">
            <CornerUpLeft className="size-4" />
            退回原因
          </p>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{returned.note}</p>
          {previous && "recoveredAt" in previous && (
            <p className="text-sm leading-relaxed">
              上次提交的恢复时刻 {timeText(previous.recoveredAt)}。本次留空不沿用。
            </p>
          )}
          {previous && previous.proposedLostKwh !== undefined && (
            <p className="text-sm leading-relaxed">
              上次补报 {lossText(previous.proposedLostKwh)} 已退回，本次留空不沿用。
            </p>
          )}
        </div>
      )}
      {item.result && !submitting && (
        <div className="space-y-1.5">
          <h3 className="font-medium">最新处理结果</h3>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">{item.result}</p>
        </div>
      )}
      {review.error && (
        <p role="alert" className="text-destructive">
          {review.error}
        </p>
      )}
      {review.amount !== undefined && (
        <p className="bg-muted/50 rounded-lg p-3 leading-relaxed tabular-nums">
          本次补报损失电量 <strong>{number(review.amount)} kWh</strong>，待审核员确认。归档前不计入演示月报。
        </p>
      )}
      {access && (
        <>
          {submitting && "startedAt" in item && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {!item.startedAt && (
                  <Button size="sm" variant="outline" disabled={blocked} onClick={() => perform("start", "")}>
                    <Clock />
                    记录开始处理
                  </Button>
                )}
                {!progressOpen && (
                  <Button ref={recordProgress} size="sm" variant="outline" disabled={blocked} onClick={toggleProgress}>
                    <NotebookPen />
                    记录进展
                  </Button>
                )}
                {hasProgress && <span className="text-muted-foreground text-sm">进展尚未保存</span>}
              </div>
              {progressOpen && (
                <div className="bg-muted/30 space-y-2 rounded-lg border p-3">
                  <Label htmlFor="defect-progress">本次处理进展（必填）</Label>
                  <Textarea
                    ref={progressField}
                    id="defect-progress"
                    maxLength={1000}
                    value={progress}
                    disabled={blocked}
                    placeholder="填写检查情况或已完成的处理步骤"
                    onChange={(event) => setProgress(event.target.value)}
                  />
                  <HistoricalResultFields
                    value={original}
                    onChange={setOriginal}
                    disabled={blocked}
                    missingSource={missingSource}
                  />
                  <fieldset className="min-w-0 space-y-2">
                    <legend className="text-sm font-medium">本次进展附图</legend>
                    <DefectPhotoPicker
                      photos={progressPhotos}
                      onChange={setProgressPhotos}
                      disabled={busy || preparingResult || Boolean(failure?.conflict)}
                      onPreparing={setPreparingProgress}
                    />
                  </fieldset>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {missingSource && (
                      <span id="defect-source-error" className="text-destructive mr-auto text-sm" role="alert">
                        请补充虚构历史资料的来源说明。
                      </span>
                    )}
                    <Button size="sm" variant="ghost" disabled={blocked} onClick={toggleProgress}>
                      取消
                    </Button>
                    <Button
                      size="sm"
                      disabled={!progressNote || missingSource || blocked}
                      onClick={() => perform("progress", progressNote)}
                    >
                      保存进展
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
          <form
            id="defect-processing"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (submitting) perform("submit");
            }}
          >
            <Label htmlFor="defect-note">
              {returned && "修订"}
              {submitting ? "消缺措施与处理结果（必填）" : "审核意见（退回必填，归档选填）"}
            </Label>
            <Textarea
              ref={noteField}
              id="defect-note"
              required={submitting}
              maxLength={1000}
              disabled={blocked}
              value={note}
              className="min-h-20"
              onChange={(event) => setNote(event.target.value)}
            />
            {submitting && "recoveredAt" in item && (
              <div className="space-y-2">
                <Label htmlFor="defect-recovered">本次恢复时刻（选填，东八区）</Label>
                <Input
                  id="defect-recovered"
                  type="datetime-local"
                  step={1}
                  min={recoveryMin}
                  className="max-w-sm"
                  value={recoveredAt}
                  disabled={blocked}
                  aria-invalid={earlyRecovery}
                  aria-describedby={earlyRecovery ? "defect-recovered-error" : undefined}
                  aria-description="归档不自动补记恢复时刻"
                  onChange={(event) => setRecoveredAt(event.target.value)}
                />
                {earlyRecovery && (
                  <p id="defect-recovered-error" role="alert" className="text-destructive text-sm">
                    {earliest === null
                      ? "原发现时间或时区不明，请核对或留空恢复时间。"
                      : `恢复时刻不能早于 ${recoveryMin?.replace("T", " ")}。`}
                  </p>
                )}
              </div>
            )}
            <LossInput role={role} item={item} value={loss} onChange={setLoss} disabled={blocked} />
            {submitting && (
              <fieldset className="min-w-0 space-y-2">
                <legend className="text-sm font-medium">本次处理结果附图{previous && "（不沿用历史图片）"}</legend>
                <DefectPhotoPicker
                  photos={resultPhotos}
                  onChange={setResultPhotos}
                  disabled={busy || preparingProgress || Boolean(failure?.conflict)}
                  onPreparing={setPreparingResult}
                />
              </fieldset>
            )}
          </form>
          {hasDraft && !saving && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" className="text-muted-foreground">
                草稿未保存
              </p>
              <Button type="button" size="sm" variant="outline" onClick={() => setDiscard("all")}>
                放弃草稿
              </Button>
            </div>
          )}
          <Failure failure={failure} onRefresh={() => guard.request(refresh)} />
          {busy && (
            <p role="status" className="text-muted-foreground text-xs">
              正在保存本次记录…
            </p>
          )}
          <Dialog
            open={discard !== null || Boolean(guard.pending)}
            onOpenChange={(open) => {
              if (!open) cancelDiscard();
            }}
          >
            <DialogContent
              onOpenAutoFocus={(event) => {
                const opener = document.activeElement;
                discardFocus.current = {
                  dialog: event.target,
                  item,
                  target: opener instanceof HTMLElement && opener !== document.body ? opener : null,
                };
              }}
              onCloseAutoFocus={(event) => {
                const origin = discardFocus.current;
                if (!origin || origin.dialog !== event.target || origin.item !== openItem.current) return;
                discardFocus.current = null;
                restoreDiscardFocus(event, origin.target, noteField.current, recordProgress.current);
              }}
            >
              <DialogHeader>
                <DialogTitle>{discardProgress ? "放弃本次进展？" : "放弃尚未保存的内容？"}</DialogTitle>
                <DialogDescription>
                  {discardProgress ? "本次进展的文字、历史资料和选图将被清除，处理结果草稿会保留。" : discardMessage}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={cancelDiscard}>
                  返回表单
                </Button>
                <Button variant="destructive" disabled={saving} onClick={discardDraft}>
                  {discardProgress ? "放弃进展" : "放弃并继续"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <div className="flex flex-wrap justify-end gap-2">
            {submitting ? (
              <Button
                type="submit"
                form="defect-processing"
                disabled={blocked || !note.trim() || earlyRecovery || hasProgress || proposal === null}
              >
                <Send />
                {item.status === "returned" ? "重新提交" : "提交审核"}
              </Button>
            ) : (
              <>
                <Button variant="outline" disabled={blocked || !note.trim()} onClick={() => perform("return")}>
                  <CornerUpLeft />
                  退回补充
                </Button>
                <Button disabled={blocked || !!review.error} onClick={() => setConfirming(true)}>
                  <Archive />
                  审核归档
                </Button>
                <Dialog open={confirming} onOpenChange={setConfirming}>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle>确认归档这条缺陷？</DialogTitle>
                      <ArchiveDescription item={item} />
                    </DialogHeader>
                    {confirming && (
                      <ArchiveActions
                        key={`${item.version}:${review.amount}`}
                        amount={review.amount}
                        cancel={() => setConfirming(false)}
                        confirm={(value) => perform("archive", note, value)}
                      />
                    )}
                  </DialogContent>
                </Dialog>
              </>
            )}
          </div>
        </>
      )}
      {!access && (
        <p className="text-muted-foreground text-[0.8125rem]">
          {item.status === "archived" && "已归档，处理记录只读。归档不会更改设备告警状态。"}
          {item.status === "submitted" && "等待审核员审核消缺结果。"}
          {(item.status === "reported" || item.status === "returned") && "等待运行员提交消缺结果。"}
        </p>
      )}
    </div>
  );
}

export function DefectDetail({
  id,
  currentCategory,
  refresh,
  guard,
  reviewVersion,
  work,
}: {
  id: string;
  currentCategory?: ManagedCategory;
  refresh: () => void;
  guard: ReturnType<typeof useEditGuard>;
  reviewVersion?: number;
  work?: { stationName: string; process: boolean };
}) {
  const { station, role, actorId } = useStation();
  const detail = useResource<Detail>(role, detailPath(station.id, id), actorId);
  const item = detail.data;
  if (!item) return <Pending {...detail} />;
  if (item.id !== id || item.stationId !== station.id) {
    return <Pending error="工单与所选电站或编号不符，请重新加载。" reload={refresh} />;
  }
  if (item.withdrawal) {
    return (
      <section className="panel space-y-3 p-4">
        <h2 className="panel-title">已撤回原单 · {work?.stationName ?? station.name}</h2>
        <WithdrawnRecord item={item} />
        <Button variant="outline" size="sm" onClick={refresh}>
          刷新有效清单
        </Button>
      </section>
    );
  }
  if (reviewVersion !== undefined && (item.version !== reviewVersion || item.status !== "submitted")) {
    return <Pending error="待审核工单已变更，请重新加载后再核对。" reload={refresh} />;
  }
  return (
    <section className="panel @container min-w-0 wrap-anywhere">
      {work ? (
        <WorkSummary item={item} stationName={work.stationName} history={item.history} />
      ) : (
        <DefectSummary item={item} currentCategory={currentCategory} history={item.history} />
      )}
      {item.imageryId && (
        <div className="px-4 @xl:px-5">
          <SurveyEvidence key={item.id} item={item} />
        </div>
      )}
      {(!work || work.process) && (
        <Processing
          key={JSON.stringify([station.id, role, actorId, id])}
          item={item}
          update={detail.replace}
          refresh={refresh}
          guard={guard}
        />
      )}
      <div className="space-y-4 p-4 @xl:px-5">
        <h3 className="panel-title">
          处理时间线 <span className="text-muted-foreground ml-1 text-xs font-normal">东八区</span>
        </h3>
        <Timeline defectId={item.id} history={item.history} />
      </div>
    </section>
  );
}

export function DefectSummary({
  item,
  currentCategory,
  history,
}: {
  item: Defect;
  currentCategory?: ManagedCategory;
  history?: Detail["history"];
}) {
  const historyTitle = useRef<HTMLHeadingElement>(null);
  const unknownLoss = item.status === "archived" ? "未知（未报）" : "初报未知";
  const fields = [
    ["所属设备", `${item.deviceName || "设备名未记录"} · ${item.deviceId?.trim() ? item.deviceId : "编号未记录"}`],
    ["缺陷等级", levels[item.level]],
    ["缺陷位置", item.location || "未填写"],
    ["发现人", item.discoveredBy ?? "—"],
    ["影响发电功率（kW）", powerText(item.affectedPowerKw)],
    ["损失电量", item.lostKwh === null ? unknownLoss : lossText(item.lostKwh)],
    ["报缺时停机情况", item.shutdown ? "已停机" : "未停机"],
    ["开始处理", timeText(item.startedAt)],
    ["发现时间", timeText(item.discoveredAt)],
    ["报缺时间（东八区）", timeText(item.reportedAt)],
    ["本次恢复时刻", timeText(item.recoveredAt)],
    ["归档时间", timeText(item.archivedAt)],
    ["发现至记录恢复", elapsedText(item.recoverySeconds)],
    ["报缺至归档", elapsedText(item.elapsedSeconds)],
  ];

  return (
    <div className="space-y-3 border-b p-4 @xl:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="panel-title">
          {item.deviceType?.trim() ? item.deviceType : "设备类型未记录"} · {item.categoryName || "缺陷类别未记录"}
        </h2>
        <StatusLabel status={item.status} />
        <span className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          #{item.id} · V{item.version}
        </span>
        {history && (
          <Dialog>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline" className="ml-auto">
                <History />
                历次记录（{history.length}）
              </Button>
            </DialogTrigger>
            <DialogContent
              className="sm:max-w-2xl"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                historyTitle.current?.focus({ preventScroll: true });
              }}
            >
              <DialogHeader>
                <DialogTitle ref={historyTitle} tabIndex={-1}>
                  历次处理与审核记录
                </DialogTitle>
                <DialogDescription className="[overflow-wrap:anywhere]">
                  {item.deviceName} · {item.categoryName} · #{item.id} · 东八区
                </DialogDescription>
              </DialogHeader>
              <Timeline defectId={item.id} history={history} newestFirst />
              <DialogFooter showCloseButton />
            </DialogContent>
          </Dialog>
        )}
      </div>
      <OrderCategoryReference item={item} canReadHistory={!!history || !!currentCategory} />
      {currentCategory && (!currentCategory.enabled || currentCategory.name !== item.categoryName) && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          工单保留报缺时的类别名称，目录记录为{categoryLabel(currentCategory, false)}。
        </p>
      )}
      <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">{item.description}</p>
      <dl className="grid gap-x-5 gap-y-3 border-y py-3 text-[length:var(--work-body)] @[545px]:grid-cols-2 @[1000px]:grid-cols-3">
        {fields.map(([name, value]) => (
          <div key={name} className="min-w-0 space-y-1">
            <dt className="text-muted-foreground shrink-0">{name}</dt>
            <dd className="[overflow-wrap:anywhere] tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {item.safetyMeasures && (
        <div className="space-y-1 text-[0.8125rem]">
          <h3 className="text-muted-foreground">安全措施（报缺时登记）</h3>
          <p className="wrap-anywhere whitespace-pre-wrap">{item.safetyMeasures}</p>
        </div>
      )}
      <CurrentDuration item={item} detail />
    </div>
  );
}
