import { useEffect, useEffectEvent, useId, useState } from "react";

import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { ReviewStage } from "./history";
import type { Report } from "./report";
import {
  actionLabel,
  matchesReviewReceipt,
  matchesTimeline,
  mayReview,
  type ReviewAction,
  type ReviewOrigin,
  type ReviewRequest,
  reviewNoteError,
  reviewRequest,
  sameOrigin,
  sourceDigest,
  type Timeline,
} from "./review";

type Loaded = { timeline?: Timeline; error?: string };

export function useReview(report: Report | undefined, origin: ReviewOrigin | undefined, updated: () => void) {
  const { station, role } = useStation();
  const submitted = report?.status === "submitted" ? report : undefined;
  const path =
    submitted?.id && stationPath(station.id, `checklists/reports/${encodeURIComponent(submitted.id)}/review`);
  const [loaded, setLoaded] = useState<Loaded>({});
  const [note, setNote] = useState("");
  const [action, setAction] = useState<ReviewAction>();
  const [uncertain, setUncertain] = useState<ReviewRequest>();
  const { busy, execute, failure } = useOperation();
  const { timeline } = loaded;
  const refreshSummary = useEffectEvent(updated);

  useEffect(() => {
    if (!submitted || !path || submitted.review == null) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(report: Report, url: string) {
      if (!globalThis.crypto?.subtle) throw new ApiError("当前环境无法核对原表，请使用本机地址或 HTTPS 连接。", 0);
      if (
        !origin ||
        report.stationId !== station.id ||
        !sameOrigin(report, origin) ||
        (await sourceDigest(report)) !== report.review?.sourceDigest
      ) {
        throw new ApiError("原表与所选记录或复核摘要不符，请重新核对。", 0);
      }
      signal.throwIfAborted();
      const data = await jsonRequest<Timeline>(role, url, signal);
      if (!matchesTimeline(data, report)) throw new ApiError("复核记录不完整或与原表不符，请重新核对。", 0);
      return data;
    }
    void load(submitted, path).then(
      (data) => {
        if (signal.aborted) return;
        setLoaded({ timeline: data });
        // 别人可能已在列表加载后完成下一步，同步刷新原查询，保留当前详情。
        if (data.version !== origin?.review?.version) refreshSummary();
      },
      (error) => {
        if (!signal.aborted) setLoaded({ error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [origin, path, submitted, station.id, role]);

  function accept(data: Timeline) {
    setLoaded({ timeline: data });
    setNote("");
    setAction(undefined);
    setUncertain(undefined);
    updated();
    toast.success(uncertain ? "已核实本次操作，复核记录已更新。" : "月检复核记录已更新。");
  }

  function submit() {
    if (
      !submitted ||
      !path ||
      !timeline ||
      submitted.stationId !== station.id ||
      !matchesTimeline(timeline, submitted) ||
      !action ||
      busy ||
      uncertain ||
      failure?.conflict ||
      !mayReview(role, timeline.status, action) ||
      reviewNoteError(note, action !== "confirm")
    )
      return;
    const request = reviewRequest(timeline, role, action, note);
    setAction(undefined);
    void execute(async (signal) => {
      try {
        const data = await jsonRequest<Timeline>(role, path, signal, { method: "POST", body: request });
        if (matchesReviewReceipt(data, submitted, timeline, request)) return data;
      } catch (error) {
        const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
        if (signal.aborted || rejected) throw error;
      }
      if (!signal.aborted) setUncertain(request);
      throw new ApiError("未收到与本次操作相符的回执。", 0);
    }, accept);
  }

  function recover() {
    if (!submitted || submitted.stationId !== station.id || !path || !timeline || !uncertain || busy) return;
    // 仅按原单号读取。未找到完整回执时保留本次请求号和输入，绝不重新发送。
    void execute(async (signal) => {
      try {
        const data = await jsonRequest<Timeline>(role, path, signal);
        if (!matchesReviewReceipt(data, submitted, timeline, uncertain))
          throw new ApiError("未查到与本次操作完全一致的记录，请稍后再核对。", 0);
        return data;
      } catch (error) {
        throw new ApiError(errorMessage(error), 0);
      }
    }, accept);
  }

  const dirty = Boolean(note || action || uncertain);
  let notice: string | undefined;
  if (busy) notice = "正在处理月检复核，请稍候。";
  else if (uncertain) notice = "月检复核回执尚未核实，请先按请求号核对。";
  else if (dirty) notice = "月检复核有未保存的内容，请先完成或取消操作。";
  return { ...loaded, note, setNote, action, setAction, submit, busy, failure, recover, uncertain, notice, dirty };
}

function ReviewHistory({ timeline }: { timeline: Timeline }) {
  if (!timeline.history.length) return <p className="text-muted-foreground">尚无复核记录。</p>;
  return (
    <ol aria-label="月检复核记录，最新在前" className="divide-y">
      {[...timeline.history].reverse().map((entry) => (
        <li key={entry.requestId} className="space-y-1 py-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium">
              第 {Math.ceil(entry.version / 2)} 轮 · {actionLabel(entry.action)}
            </span>
            <span>{roles[entry.role].name}</span>
            <time className="text-muted-foreground text-xs tabular-nums" dateTime={entry.at}>
              {timestamp(entry.at)}
            </time>
          </div>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{entry.note || "未填写意见"}</p>
        </li>
      ))}
    </ol>
  );
}

type ReviewProps = {
  review: ReturnType<typeof useReview>;
  refresh: () => void;
};

const confirmations = {
  confirm: { message: "通过后不能再次退回，请确认已核对全部检查项目。", button: "确认通过" },
  return: { message: "退回后将等待运行员补充说明。", button: "确认退回" },
  supplement: { message: "提交后将交回审核员复核。", button: "确认提交补充" },
};

function ReviewControls({ review, refresh, supplement }: ReviewProps & { supplement: boolean }) {
  const { action, note, busy, uncertain, failure } = review;
  if (uncertain) {
    return (
      <div className="space-y-2">
        <p role="status">请先核对结果。核对只查询记录，不会再次提交。</p>
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">请求号 {uncertain.requestId}</p>
        <Button variant="outline" disabled={busy} onClick={review.recover}>
          <RefreshCw />
          {busy ? "核对中…" : "按请求号核对"}
        </Button>
      </div>
    );
  }
  if (failure?.conflict)
    return (
      <Button variant="outline" onClick={refresh}>
        关闭并刷新
      </Button>
    );
  if (busy) return <p role="status">正在提交…</p>;
  if (action) {
    return (
      <div className="space-y-2">
        <p role="status">{confirmations[action].message}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => review.setAction(undefined)}>
            返回编辑
          </Button>
          <Button onClick={review.submit}>{confirmations[action].button}</Button>
        </div>
      </div>
    );
  }
  const missing = Boolean(reviewNoteError(note, true));
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {supplement ? (
        <Button disabled={missing} onClick={() => review.setAction("supplement")}>
          提交补充
        </Button>
      ) : (
        <>
          <Button variant="outline" disabled={missing} onClick={() => review.setAction("return")}>
            退回补充
          </Button>
          <Button disabled={!!reviewNoteError(note, false)} onClick={() => review.setAction("confirm")}>
            复核通过
          </Button>
        </>
      )}
    </div>
  );
}

function ReviewEditor({ review, refresh, supplement }: ReviewProps & { supplement: boolean }) {
  const inputId = useId();
  const { note, busy, uncertain, failure, action } = review;
  const invalid = reviewNoteError(note, false);
  return (
    <div className="bg-muted/40 min-w-0 space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <label htmlFor={inputId} className="font-medium">
          {supplement ? "补充说明（必填）" : "复核意见（退回时必填）"}
        </label>
        <span className="text-muted-foreground text-xs tabular-nums">{Array.from(note).length} / 500</span>
      </div>
      <Textarea
        id={inputId}
        value={note}
        readOnly={busy || !!uncertain || !!failure?.conflict || !!action}
        aria-invalid={!!invalid}
        placeholder={supplement ? "请说明本轮补充内容" : "请写明需补充的内容，复核通过时可留空"}
        onChange={(event) => review.setNote(event.target.value)}
        className="bg-background min-h-20 [overflow-wrap:anywhere]"
      />
      {invalid && (
        <p role="alert" className="text-destructive">
          {invalid}
        </p>
      )}
      {failure && (
        <p role="alert" className="text-destructive [overflow-wrap:anywhere]">
          {failure.message}
        </p>
      )}
      <ReviewControls review={review} refresh={refresh} supplement={supplement} />
    </div>
  );
}

type PanelProps = ReviewProps & { report: Report; role: Role };

function ReviewBody({ report, review, refresh, role }: PanelProps) {
  if (report.review === undefined) {
    return <p className="text-muted-foreground">当前服务暂不支持复核，仍可查阅和导出原表。</p>;
  }
  const error = report.review === null ? "原报告与复核记录不一致，已暂停复核。请核对原表。" : review.error;
  if (error) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-destructive">{error}</p>
        <Button variant="outline" size="sm" onClick={refresh}>
          关闭并刷新
        </Button>
      </div>
    );
  }
  const { timeline } = review;
  if (!timeline) {
    return (
      <p role="status" className="text-muted-foreground">
        正在核对原表和复核记录…
      </p>
    );
  }
  const canReview = mayReview(role, timeline.status, "confirm");
  const canSupplement = mayReview(role, timeline.status, "supplement");
  return (
    <>
      <ReviewHistory timeline={timeline} />
      <p className="text-muted-foreground text-xs leading-5">
        复核和补充不会改动原表。复核通过不代表异常已整改。
        {!canReview &&
          !canSupplement &&
          timeline.status !== "confirmed" &&
          (timeline.status === "returned" ? "等待运行员补充说明。" : "等待审核员复核。")}
      </p>
      {(canReview || canSupplement) && <ReviewEditor review={review} refresh={refresh} supplement={canSupplement} />}
    </>
  );
}

export function ReviewPanel(props: PanelProps) {
  const { timeline } = props.review;
  return (
    <section aria-label="月检复核" className="min-w-0 shrink-0 space-y-3 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">月检复核</h3>
        {timeline && <ReviewStage review={timeline} />}
        {timeline && <span className="text-muted-foreground text-xs">复核 V{timeline.version} · 北京时间</span>}
      </div>
      <ReviewBody {...props} />
    </section>
  );
}
