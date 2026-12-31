import { useEffect, useState } from "react";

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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, requireCurrentActor } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { detailPath } from "./photo-requests";
import { RecordNumber } from "./record-number";
import {
  type CheckedSource,
  canCheckTermination,
  checkedSource,
  type Originals,
  type TerminationReceipt,
  verifyRetention,
} from "./termination";
import { type Lesson, matchesLesson } from "./training-photo";

function Facts({ source, stage }: { source: CheckedSource["source"]; stage: string }) {
  const step = source.workHistory[0];
  return (
    <div className="bg-muted/50 space-y-2 rounded-lg border p-3 text-sm">
      <p className="font-medium text-balance">
        <time className="whitespace-nowrap">{source.date}</time>{" "}
        <span className="inline-block max-w-full">{source.project}</span> {source.title}
      </p>
      <p className="flex flex-wrap gap-x-3">
        <span>负责人 {source.owner}</span>
        <span>更新于 {timestamp(source.updatedAt)}</span>
      </p>
      <p className="whitespace-pre-wrap">培训内容 · {source.content}</p>
      <p className="flex flex-wrap gap-x-2">
        <span>原进度 处理中 V{step.version}</span>
        <span>{roles[step.role].name}</span>
        <time dateTime={step.at}>{timestamp(step.at)}</time>
      </p>
      <p>
        签到 {source.attendees} 人 · {stage}
      </p>
      <p className="whitespace-pre-wrap">效果评估 · {source.assessment || "未填写"}</p>
      <p className="flex flex-wrap gap-x-2">
        <span>已存原件</span>
        <span>图片 {source.photos.length} 张</span>
        <span>PDF {source.pdfs.length} 份</span>
      </p>
      {[...source.photos, ...source.pdfs].map((file) => (
        <p key={file.id} className="text-muted-foreground text-balance">
          <span className="inline-block max-w-full">
            {file.mime === "application/pdf" ? "PDF" : "图片"} V{file.version} 第 {file.position} 份
          </span>{" "}
          {file.name} <RecordNumber label="原件号" value={file.id} />
        </p>
      ))}
    </div>
  );
}

type Props = {
  record: Lesson;
  stage: string;
  current: boolean;
  readList: (signal: AbortSignal) => Promise<{ records: Lesson[]; apply: () => void } | undefined>;
  close: (reload: boolean) => void;
};

export function TerminationDialog({ record, stage, current, readList, close }: Props) {
  const { station, role, actorId } = useStation();
  const [scope] = useState({ role, actorId, stationId: station.id });
  const path = detailPath(station.id, record.id);
  const active = current && scope.actorId === actorId && role === "operator" && canCheckTermination(record, station.id);
  const [checked, setChecked] = useState<CheckedSource>();
  const [issue, setIssue] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [attempt, setAttempt] = useState<{ receipt?: TerminationReceipt } | null>(null);
  const { busy, failure, execute } = useOperation();
  const dirty = !!reason || confirmed;
  const notice = attempt
    ? "终止结果待核对。关闭会放弃本次输入，请按原号查看记录，勿重复提交。"
    : "关闭会放弃本场培训尚未提交的终止原因和确认。";
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, notice);
  useScopeChangeNotice(busy || dirty ? "请先完成核对或关闭培训终止窗口。" : undefined, {
    month: true,
    navigation: true,
  });

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        requireCurrentActor(scope, signal);
        const detail = await jsonRequest<Originals>(scope.role, `${path}/originals`, signal);
        const result = await checkedSource(record, detail);
        if (signal.aborted) return;
        if (result) setChecked(result);
        else setIssue("未核清本场终止资格、版本、进度履历或原件清单。请关闭并刷新清单，按原号查看。");
      } catch {
        if (!signal.aborted) setIssue("暂时无法核对本场原件详情。请关闭并刷新清单后重新查看。");
      }
    }
    void read();
    return () => controller.abort();
  }, [active, path, record, scope]);

  const note = trimFormText(reason);
  const length = Array.from(reason).length;
  const locked = busy || !!failure?.conflict || !!attempt || !active;
  const ready = !!note && length <= 240 && confirmed;
  const warning = active ? issue : "当前场次或选择已变化，请关闭并刷新清单。";
  const refresh = !!warning || !!failure?.conflict || !!attempt;
  const action = attempt ? "仅按原号重查" : "确认终止后续填报";
  function requestClose() {
    if (!busy) confirmDiscard(() => close(refresh));
  }

  function submit() {
    if (warning || !checked || !ready || busy || failure?.conflict) return;
    const { source, sourceDigest } = checked;
    void execute(
      async (signal) => {
        requireCurrentActor(scope, signal);
        let receipt = attempt?.receipt;
        if (!attempt) {
          try {
            receipt = await jsonRequest<TerminationReceipt>(role, `${path}/terminate`, signal, {
              method: "POST",
              body: { version: source.version, sourceDigest, confirm: true, reason: note },
            });
          } catch (error) {
            if (error instanceof ApiError && error.status === 400) throw error;
            if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
              throw new ApiError(`${error.message} 请关闭并刷新清单后重新核对。`, 409);
            }
            // 未收到明确回执时也只允许查原号，不重发。
          }
          signal.throwIfAborted();
          setAttempt({ receipt });
        }
        try {
          requireCurrentActor(scope, signal);
          const detail = await jsonRequest<Originals>(role, `${path}/originals`, signal);
          requireCurrentActor(scope, signal);
          const list = await readList(signal);
          const { attachments: _attachments, ...history } = detail;
          if (list) {
            const result = verifyRetention(source, note, history, list.records, receipt);
            if (result && matchesLesson(detail, result.record)) {
              return { result, apply: list.apply };
            }
          }
        } catch {
          signal.throwIfAborted();
        }
        throw new ApiError("结果尚未核实，请勿重复提交。请按原号重查终止历史和当前清单。", 502);
      },
      ({ result, apply }) => {
        apply();
        close(false);
        if (result.confirmed) toast.success(`培训 ${source.id} 已终止后续填报 · V${source.version + 1}`);
        else toast.info(`原号 ${source.id} 的历史和清单已有相符终止记录。本次回执未核实，请勿重复提交。`);
      },
    );
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          showCloseButton={!busy}
          className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-2xl"
        >
          <DialogHeader>
            <DialogTitle>核对培训终止条件</DialogTitle>
            <DialogDescription className="text-balance">
              <span className="inline-block max-w-full">{station.name}</span>{" "}
              <RecordNumber label={`培训号 V${record.version}`} value={record.id} />
            </DialogDescription>
          </DialogHeader>
          <section
            aria-label="培训资料与终止原因"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: 先查看长文与原件，再填写终止原因。
            tabIndex={0}
            className="focus-visible:outline-ring min-h-0 min-w-0 space-y-3 overflow-y-auto overscroll-contain p-1 text-sm wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {warning && <p role="alert">{warning}</p>}
            {!warning && !checked && <Pending reload={requestClose} />}
            {!warning && checked && (
              <>
                <Facts source={checked.source} stage={stage} />
                <p>
                  本场终止后只读，不能再修改或追加材料。原号、进度、签到、评估与原件保留，终止不代表已完成或未开展。
                </p>
                <Label htmlFor="training-end-reason">终止原因（必填，最多 240 字）</Label>
                <Textarea
                  id="training-end-reason"
                  required
                  value={reason}
                  disabled={locked}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setConfirmed(false);
                  }}
                />
                {length > 240 && (
                  <p role="alert" className="text-destructive">
                    已输入 {length} 字，请缩短至 240 字以内。
                  </p>
                )}
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    required
                    checked={confirmed}
                    disabled={locked || !note || length > 240}
                    className="mt-1 size-4 shrink-0"
                    onChange={(event) => setConfirmed(event.target.checked)}
                  />
                  已核对原号和资料，仅终止本场填报
                </label>
              </>
            )}
          </section>
          <div className="min-w-0 space-y-2">
            <Failure failure={failure} />
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={requestClose}>
                {refresh ? "关闭并刷新清单" : "关闭"}
              </Button>
              {!warning && checked && !failure?.conflict && (
                <Button variant={attempt ? "outline" : "destructive"} disabled={busy || !ready} onClick={submit}>
                  {busy ? "正在核对…" : action}
                </Button>
              )}
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
      {discardDialog}
    </>
  );
}
