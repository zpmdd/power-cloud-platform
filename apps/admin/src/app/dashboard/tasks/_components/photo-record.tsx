import { type PhotoRef, type Station, type Task, timestamp } from "@/lib/power";

import { answerText } from "./answers";
import { completionKey } from "./inspection-record";
import { taskIssue } from "./task-history";

export function linkedPhotoRecord(task: Task, photo: PhotoRef, station: Pick<Station, "id" | "name">) {
  if (task.stationId !== station.id || taskIssue(task)) return null;

  // 同一张照片可沿用到多次填报。历史图取所点的原引用，仅整单当前照片对应最近一次提交。
  const matches = task.history.filter((entry) => entry.action === "submit" && entry.photos?.includes(photo));
  if (matches.length > 1) return null;
  const entry =
    matches[0] ?? (task.photos?.includes(photo) ? task.history.findLast((row) => row.action === "submit") : undefined);
  if (!entry?.photos) return null;
  const index = entry.photos.findIndex((row) => row.id === photo.id);
  if (index < 0) return null;

  const photoItems = entry.inspectionRecord?.photoItems;
  const itemId = Array.isArray(photoItems) && photoItems.length === entry.photos.length ? photoItems[index] : null;
  const item = itemId ? task.inspectionItems?.find((row) => row.id === itemId) : undefined;
  const owner = !task.itemsUnverified && item && completionKey(item) ? item.inspectionObject : undefined;
  return { entry, item, owner, stationName: station.name, version: task.history.indexOf(entry) + 1 };
}

type RecordProps = { record: NonNullable<ReturnType<typeof linkedPhotoRecord>> };

export function WorkRecordWindow({ record, id, open }: RecordProps & { id: string; open: boolean }) {
  const { entry, owner, stationName, version } = record;
  return (
    <section
      id={id}
      hidden={!open}
      aria-label="工作记录"
      className="bg-popover text-popover-foreground absolute bottom-2 left-2 max-h-[calc(100%-1rem)] w-[min(21rem,calc(100%-1rem))] space-y-1 overflow-y-auto overscroll-contain rounded-lg border p-3 text-sm wrap-anywhere shadow-md"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="font-medium">工作记录</h3>
        <span className="text-muted-foreground text-xs">来自填报记录 · V{version}</span>
      </div>
      {stationName?.trim() && <p>当前电站 {stationName}</p>}
      <p>
        提交时间（北京时间）{" "}
        <time className="tabular-nums" dateTime={entry.at}>
          {timestamp(entry.at)}
        </time>
      </p>
      {typeof owner?.name === "string" && owner.name.trim() && (
        <>
          {owner.kind === "area" && <p>归属区域 {owner.name}</p>}
          {owner.kind === "device" && <p>关联设备 {owner.name}</p>}
        </>
      )}
      <p className="text-muted-foreground text-xs">仅供对照，不写入原图或下载文件。</p>
    </section>
  );
}

export function PhotoRecord({ record }: RecordProps) {
  const { entry, item, version } = record;
  const { start, end } = entry.inspectionRecord ?? {};
  const answer = item && entry.answers?.find((row) => row.itemId === item.id);

  return (
    <section aria-label="关联填报记录" className="space-y-1 rounded-lg border p-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-medium">关联填报记录 · V{version}</h3>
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
