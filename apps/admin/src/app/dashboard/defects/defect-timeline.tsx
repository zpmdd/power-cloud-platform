import { Archive, ClipboardPlus, Clock, CornerUpLeft, NotebookPen, Pencil, Send, Undo2 } from "lucide-react";

import { number, roles } from "@/lib/power";

import { DefectPhotos } from "./defect-photos";
import { type Correction, elapsedText, type OrderDetail, timeText, validLoss } from "./defects";
import { instant } from "./elapsed";
import { HistoricalResultNote } from "./historical-result";

const actions = {
  report: { label: "设备报缺", icon: ClipboardPlus },
  correct: { label: "订正缺陷原单", icon: Pencil },
  withdraw: { label: "撤回误报", icon: Undo2 },
  start: { label: "开始处理", icon: Clock },
  progress: { label: "处理进展", icon: NotebookPen },
  submit: { label: "提交审核", icon: Send },
  return: { label: "退回补充", icon: CornerUpLeft },
  archive: { label: "审核归档", icon: Archive },
};

export function lossText(value: number) {
  return validLoss(value) ? `${number(value)} kWh` : "数值异常";
}

export function CorrectionValues({ before, after }: Correction) {
  return (
    <div className="bg-muted/50 mt-2 grid gap-3 rounded-md p-3 text-sm wrap-anywhere whitespace-pre-wrap sm:grid-cols-2">
      {[before, after].map((text, index) => (
        <div key={index === 0 ? "before" : "after"} className="space-y-1">
          <strong className="font-medium">{index === 0 ? "订正前" : "订正后"}</strong>
          <p>描述 · {text.description || "待填写"}</p>
          <p>位置 · {text.location || "未记录"}</p>
        </div>
      ))}
    </div>
  );
}

export function Timeline({
  defectId,
  history,
  newestFirst,
}: {
  defectId: string;
  history: OrderDetail["history"];
  newestFirst?: boolean;
}) {
  const firstSubmission = history.find((event) => event.action === "submit");
  const hasProposals = history.some((event) => event.proposedLostKwh !== undefined);
  const events = newestFirst ? [...history].reverse() : history;
  if (!events.length) return <p className="text-muted-foreground text-sm">暂无处理记录。</p>;
  return (
    <ol>
      {events.map((event, index) => {
        const { label, icon: Icon } = actions[event.action];
        const next = events[index + (newestFirst ? -1 : 1)];
        const resubmitted = event.action === "submit" && event !== firstSubmission;
        const at = timeText(event.at);
        return (
          <li
            key={event.version}
            className="relative flex gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3.5 not-last:before:border-l last:pb-0"
          >
            <span className="bg-card text-muted-foreground relative grid size-7 shrink-0 place-items-center rounded-full border">
              <Icon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <strong className="text-[0.8125rem] font-medium">{resubmitted ? "重新提交" : label}</strong>
                <span className="text-muted-foreground text-xs">
                  {roles[event.role].name} · V{event.version}
                </span>
                <span className="text-muted-foreground text-xs tabular-nums @2xl:ml-auto">
                  {instant(event.at) === null ? at : <time dateTime={event.at}>{at}</time>}
                </span>
              </div>
              {event.note && (
                <p className="mt-1 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">
                  {event.action === "correct" && "订正原因 · "}
                  {event.action === "withdraw" && "撤回原因 · "}
                  {event.note}
                </p>
              )}
              {event.action === "correct" && event.correction && <CorrectionValues {...event.correction} />}
              {(event.historicalResult || event.departmentMark) && (
                <HistoricalResultNote value={event.historicalResult} mark={event.departmentMark} />
              )}
              {event.action === "report" && (
                <p className="text-muted-foreground mt-1 text-xs tabular-nums">
                  发现时间 {timeText(event.discoveredAt)}
                </p>
              )}
              {event.action === "submit" && (
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed tabular-nums">
                  本次恢复时刻 {timeText(event.recoveredAt)}
                  {event.recoveredAt && <> · 发现至记录恢复 {elapsedText(event.recoverySeconds)}</>}
                </p>
              )}
              {event.action === "submit" && hasProposals && (
                <p className="mt-1 text-xs leading-relaxed tabular-nums">
                  {event.proposedLostKwh === undefined
                    ? "本次未补报损失电量"
                    : `补报损失电量 ${lossText(event.proposedLostKwh)}`}
                  {event.proposedLostKwh !== undefined && next?.action === "return" && " · 已退回，未采用"}
                  {event.proposedLostKwh !== undefined && !next && " · 待确认"}
                  {event.proposedLostKwh !== undefined &&
                    next?.action === "archive" &&
                    next.confirmedLostKwh === event.proposedLostKwh &&
                    " · 已确认归档"}
                </p>
              )}
              {event.action === "archive" && event.confirmedLostKwh !== undefined && (
                <p className="mt-1 text-xs tabular-nums">归档确认损失电量 {lossText(event.confirmedLostKwh)}</p>
              )}
              {(event.action === "progress" || event.action === "submit") && event.photos && (
                <section aria-label={`V${event.version} · ${label}附图`}>
                  <DefectPhotos defectId={defectId} photos={event.photos} origin={`${label} V${event.version}`} />
                </section>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function ReviewRecords({ defectId, history }: { defectId: string; history?: OrderDetail["history"] }) {
  const reviews = history?.filter((event) => event.action === "return" || event.action === "archive");
  return (
    <>
      <h3 className="text-sm font-semibold">原单审核记录</h3>
      <p className="text-muted-foreground text-xs">仅展示本机记录的退回与归档事件。</p>
      {reviews?.length ? (
        <Timeline defectId={defectId} history={reviews} />
      ) : (
        <p className="text-muted-foreground text-sm">
          {history ? "本单暂无退回或归档记录。" : "当前原单未提供处理历史。"}
        </p>
      )}
    </>
  );
}
