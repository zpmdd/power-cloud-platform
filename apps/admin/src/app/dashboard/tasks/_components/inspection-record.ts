import type { InspectionItem, InspectionRecord, Task } from "@/lib/power";

export function latestRecord(task: Task) {
  if (!Array.isArray(task.history)) return;
  return task.history.findLast((entry) => entry?.action === "submit")?.inspectionRecord;
}

export function recordedPhotos(entry: Task["history"][number] | undefined, itemId: string) {
  const keys = entry?.inspectionRecord?.photoItems;
  const photos = entry?.photos;
  if (!keys || !photos || keys.length !== photos.length) return [];
  return photos.filter((_, index) => keys[index] === itemId);
}

export function toSeconds(local: string) {
  return local.length === 16 ? `${local}:00` : local;
}

export function completionKey(item: InspectionItem) {
  const owner = item.inspectionObject;
  if (!owner || (owner.kind !== "device" && owner.kind !== "area")) return;
  const id = owner.kind === "device" ? owner.id : owner.name;
  if (typeof id === "string" && id.trim()) {
    return JSON.stringify([item.standardId, item.standardVersion, owner.kind, id]);
  }
}

// 每组只认派单顺序中的首项，不用巡视对象文字、答题顺序或标准范围补归属。
export function completionItems(items: InspectionItem[]) {
  const first = new Map<string, InspectionItem>();
  for (const item of items) {
    const key = completionKey(item);
    if (key && !first.has(key)) first.set(key, item);
  }
  return Array.from(first.values());
}

export function completionValues(record?: InspectionRecord) {
  const values = new Map<string, boolean>();
  const entries: ({ itemId: string; completed: boolean } | null)[] | undefined = record?.objectCompletion;
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (typeof entry?.completed === "boolean") values.set(entry.itemId, entry.completed);
    }
  }
  return values;
}

export function completionText(value?: boolean) {
  if (value === undefined) return "未登记";
  return value ? "已完成" : "未完成";
}

export function recordForSubmit(
  start: string,
  end: string,
  links: (string | null)[],
  items: InspectionItem[] = [],
  choices?: ReadonlyMap<string, boolean>,
) {
  const record: InspectionRecord = {};
  if (start && end) {
    record.start = toSeconds(start);
    record.end = toSeconds(end);
  }
  if (links.some(Boolean)) record.photoItems = links;
  if (choices?.size) {
    const entries = completionItems(items).flatMap(({ id }) => {
      const completed = choices.get(id);
      return completed === undefined ? [] : [{ itemId: id, completed }];
    });
    if (entries.length) record.objectCompletion = entries;
  }
  return record.start || record.photoItems || record.objectCompletion ? record : undefined;
}
