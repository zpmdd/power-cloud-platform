import { type PhotoRef, type Task, timestamp } from "@/lib/power";

import { answerText } from "./answers";
import { taskIssue } from "./task-history";

export function PhotoRecord({ task, photo }: { task: Task; photo: PhotoRef }) {
  if (taskIssue(task)) return null;

  // 同一张照片可沿用到多次填报。历史图取所点的原引用，仅整单当前照片对应最近一次提交。
  const matches = task.history.filter((entry) => entry.action === "submit" && entry.photos?.includes(photo));
  if (matches.length > 1) return null;
  const entry =
    matches[0] ?? (task.photos?.includes(photo) ? task.history.findLast((row) => row.action === "submit") : undefined);
  if (!entry?.photos) return null;
  const index = entry.photos.findIndex((row) => row.id === photo.id);
  if (index < 0) return null;

  const { start, end, photoItems } = entry.inspectionRecord ?? {};
  const itemId = Array.isArray(photoItems) && photoItems.length === entry.photos.length ? photoItems[index] : null;
  const item = itemId && task.inspectionItems?.find((row) => row.id === itemId);
  const answer = item && entry.answers?.find((row) => row.itemId === item.id);

  return (
    <section aria-label="关联填报记录" className="space-y-1 rounded-lg border p-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-medium">关联填报记录 · V{task.history.indexOf(entry) + 1}</h3>
        <span className="text-muted-foreground text-xs tabular-nums">
          提交时间（北京时间） <time dateTime={entry.at}>{timestamp(entry.at)}</time>
        </span>
      </div>
      {typeof start === "string" && typeof end === "string" && start && end && (
        <p className="tabular-nums">
          实际执行（北京时间） {start.replace("T", " ")} 至 {end.replace("T", " ")}
        </p>
      )}
      {item && answer && (
        <p className="whitespace-pre-wrap">
          巡视项目 {item.name} · 填报结果 {answerText(answer.value)}
        </p>
      )}
      {entry.note && <p className="whitespace-pre-wrap">本次巡检结果 {entry.note}</p>}
    </section>
  );
}
