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
  return left.id === right.id && left.name === right.name && left.mime === right.mime && left.size === right.size;
}

function storedGroup(photos: PhotoRef[]) {
  return Array.isArray(photos) && validPhotoGroup(photos) && photos.every(validRef);
}

function sameGroup(left: PhotoRef[], right: PhotoRef[]) {
  return left.length === right.length && left.every((ref, index) => sameRef(ref, right[index]));
}

export function taskPhotosConsistent(task: { photos?: PhotoRef[]; history: (Task["history"][number] | null)[] }) {
  if (task.photos !== undefined && !storedGroup(task.photos)) return false;
  if (!Array.isArray(task.history)) return true;
  let latest: PhotoRef[] | undefined;
  for (const event of task.history) {
    if (event?.photos !== undefined && !storedGroup(event.photos)) return false;
    if (event?.action === "submit") latest = event.photos;
  }
  // 旧版可能只带一处引用；有两处记录时必须对应同一次提交，空数组也参与核对。
  return task.photos === undefined || latest === undefined || sameGroup(task.photos, latest);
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
  return photoReceiptMatches(selected, after.photos, [...before.history, before], after.history.at(-1)?.photos);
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
