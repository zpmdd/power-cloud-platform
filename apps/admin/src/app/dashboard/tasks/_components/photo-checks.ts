import { isSnapshot } from "@/lib/api";
import type { PhotoRef, Task } from "@/lib/power";

import { maxPhotoBytes, maxPhotos, type Photo, supportedImage } from "./photo-files";

type Upload = { name: string; dataUrl: string };
type Selected = PhotoRef | Upload;

export function repeatedPhotoNames(photos: { name: string }[]) {
  // 普通空白在页面和读屏按钮名称中可能合并。保留原始文件名，仅对照显示效果。
  return new Set(photos.map(({ name }) => name.trim().replace(/\s+/g, " "))).size !== photos.length;
}

function validRef(photo: PhotoRef | null) {
  return (
    !!photo &&
    typeof photo.id === "string" &&
    /^[\w-]+$/.test(photo.id) &&
    typeof photo.name === "string" &&
    !!photo.name.trim() &&
    supportedImage(photo.mime) &&
    Number.isSafeInteger(photo.size) &&
    photo.size > 0 &&
    photo.size <= maxPhotoBytes &&
    (photo.sha256 === undefined || isSnapshot(photo.sha256)) &&
    !("dataUrl" in photo)
  );
}

export function validPhotoGroup(photos: (Photo | null)[]) {
  if (!Array.isArray(photos) || photos.length > maxPhotos) return false;
  const stored = new Set<string>();
  for (const photo of photos) {
    if (!photo || typeof photo !== "object") return false;
    if ("id" in photo) {
      if (!validRef(photo) || stored.has(photo.id)) return false;
      stored.add(photo.id);
    } else if (
      typeof photo.name !== "string" ||
      !photo.name.trim() ||
      typeof photo.dataUrl !== "string" ||
      !photo.dataUrl ||
      !Number.isSafeInteger(photo.size) ||
      photo.size <= 0 ||
      photo.size > maxPhotoBytes
    )
      return false;
  }
  return true;
}

function sameRef(left: PhotoRef, right: PhotoRef) {
  return (
    left.id === right.id &&
    left.name === right.name &&
    left.mime === right.mime &&
    left.size === right.size &&
    left.sha256 === right.sha256
  );
}

function storedGroup(photos: PhotoRef[]) {
  return Array.isArray(photos) && validPhotoGroup(photos) && photos.every(validRef);
}

// 巡检新图的每一处引用都带摘要。消缺使用独立的按轮记录，仍可返回四字段引用。
export function validTaskPhotos(photos: PhotoRef[]) {
  return storedGroup(photos) && !photos.some((photo) => !photo.sha256 && /^[0-9a-f]{12}8[0-9a-f]{19}$/.test(photo.id));
}

function sameGroup(left: PhotoRef[], right: PhotoRef[]) {
  return left.length === right.length && left.every((ref, index) => sameRef(ref, right[index]));
}

export function taskPhotosConsistent(task: { photos?: PhotoRef[]; history: (Task["history"][number] | null)[] }) {
  if (task.photos !== undefined && !validTaskPhotos(task.photos)) return false;
  if (!Array.isArray(task.history)) return true;
  const last = task.history.findLast((event) => event?.action === "submit");
  if (!last)
    return !task.history.length || (!task.photos?.length && task.history.every((event) => event?.photos === undefined));
  // 旧版允许只在一处留存四字段引用。显式的空数组和缺少字段含义不同。
  if (last.photos !== undefined && !validTaskPhotos(last.photos)) return false;
  if (task.photos && last.photos) {
    if (!sameGroup(task.photos, last.photos)) return false;
  } else if ((task.photos ?? last.photos)?.some((photo) => photo.sha256)) return false;
  const seen = new Map<string, PhotoRef>();
  let latest: PhotoRef[] | undefined;
  for (const event of task.history) {
    if (event?.action !== "submit") {
      if (event?.photos !== undefined) return false;
      continue;
    }
    if (event !== last && event.photos !== undefined && !validTaskPhotos(event.photos)) return false;
    const photos = event === last ? (event.photos ?? task.photos) : event.photos;
    for (const ref of photos ?? []) {
      const first = seen.get(ref.id);
      if (first && (!sameRef(first, ref) || !latest?.some((prior) => prior.id === ref.id))) return false;
      seen.set(ref.id, ref);
    }
    latest = photos;
  }
  return true;
}

type PhotoRecord = Pick<Task, "history" | "photos">;

export function latestPhotos(task: PhotoRecord) {
  if (task.photos) return task.photos;
  if (!Array.isArray(task.history)) return [];
  return task.history.findLast((event) => event?.action === "submit")?.photos ?? [];
}

// 服务器只应追加一轮。即使新一轮不再带图，回执也不能改写或移除先前的原图记录。
export function retainsPhotos(before: PhotoRecord, after: PhotoRecord) {
  return (
    before.history.every((event, index) => {
      const next = after.history[index];
      return next?.action === event.action && sameGroup(event.photos ?? [], next.photos ?? []);
    }) &&
    (after.history.at(-1)?.action === "submit" || sameGroup(latestPhotos(before), latestPhotos(after)))
  );
}

function uploadMatches(photo: Upload, ref: PhotoRef) {
  const marker = `data:${ref.mime};base64,`;
  if (photo.name.trim() !== ref.name || !photo.dataUrl.startsWith(marker)) return false;
  const length = photo.dataUrl.length - marker.length;
  const padding = photo.dataUrl.endsWith("==") ? 2 : Number(photo.dataUrl.endsWith("="));
  return length % 4 === 0 && (length * 3) / 4 - padding === ref.size;
}

// 部分旧单只在顶层保留最近一次提交的照片。即使本次已在选图器移除，其编号也不应成为新图编号。
export function submissionPhotosMatch(
  selected: Photo[],
  before: Pick<Task, "history" | "photos">,
  after: Pick<Task, "history" | "photos">,
) {
  const previous = latestPhotos(before);
  return (
    taskPhotosConsistent(after) &&
    retainsPhotos(before, after) &&
    selected.every((photo) => !("id" in photo) || previous.some((ref) => sameRef(photo, ref))) &&
    photoReceiptMatches(selected, latestPhotos(after), [...before.history, before], after.history.at(-1)?.photos)
  );
}

// 不按文件名找图。沿用旧图逐个对照编号和原资料，新图不接受已有历史编号。
export function photoReceiptMatches(
  selected: Selected[],
  received: PhotoRef[] | null | undefined,
  previous: ({ photos?: (PhotoRef | null)[] } | null)[],
  submission?: PhotoRef[],
) {
  if (received === null) return false;
  const refs = received ?? [];
  if (!storedGroup(refs) || refs.length !== selected.length) return false;
  if (submission !== undefined && (!storedGroup(submission) || !sameGroup(submission, refs))) return false;
  const priorIds = new Set<string>();
  for (const entry of previous) {
    if (!Array.isArray(entry?.photos)) continue;
    for (const photo of entry.photos) if (photo?.id) priorIds.add(photo.id);
  }
  return selected.every((photo, index) => {
    const ref = refs[index];
    return "id" in photo ? sameRef(photo, ref) : !priorIds.has(ref.id) && uploadMatches(photo, ref);
  });
}

// 先核对回执的引用，再按新编号读取本次提交的文件。同名、同格式、等长仍可能是不同照片。
export async function uploadedBytesMatch(
  selected: Selected[],
  received: PhotoRef[] | undefined,
  signal: AbortSignal,
  read: (id: string, signal: AbortSignal) => Promise<Blob>,
) {
  signal.throwIfAborted();
  if (selected.length !== (received?.length ?? 0)) return false;
  try {
    const matches = await Promise.all(
      selected.map(async (photo, index) => {
        if ("id" in photo) return true;
        const ref = received?.[index];
        if (!ref || !uploadMatches(photo, ref)) return false;
        const file = await read(ref.id, signal);
        signal.throwIfAborted();
        if (file.type !== ref.mime || file.size !== ref.size) return false;
        const sent = atob(photo.dataUrl.slice(photo.dataUrl.indexOf(",") + 1));
        const bytes = new Uint8Array(await file.arrayBuffer());
        return bytes.length === sent.length && bytes.every((value, i) => value === sent.charCodeAt(i));
      }),
    );
    signal.throwIfAborted();
    return matches.every(Boolean);
  } catch {
    // 读取失败发生在写入之后，调用方需保留草稿并阻止直接重提。
    signal.throwIfAborted();
    return false;
  }
}
