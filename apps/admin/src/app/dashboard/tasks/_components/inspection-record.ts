import type { InspectionRecord, Task } from "@/lib/power";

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

export function recordForSubmit(start: string, end: string, links: (string | null)[]) {
  const record: InspectionRecord = {};
  if (start && end) {
    record.start = toSeconds(start);
    record.end = toSeconds(end);
  }
  if (links.some(Boolean)) record.photoItems = links;
  return record.start || record.photoItems ? record : undefined;
}
