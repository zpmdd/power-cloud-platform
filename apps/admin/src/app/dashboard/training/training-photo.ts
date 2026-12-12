import { ApiError } from "@/lib/api";

import type { Attachment } from "./materials";
import type { Entry } from "./shared";

export type Lesson = Entry & {
  stationId: string;
  date: string;
  title: string;
  owner: string;
  project: string;
  attendees: number;
  content: string;
  assessment: string;
  status: "planned" | "held" | "evaluated";
};

type ImageInfo = {
  name: string;
  mime: "image/png" | "image/jpeg";
  size: number;
  sha256: string;
};
export type SelectedPhoto = ImageInfo & { dataUrl: string };
export type TrainingPhoto = ImageInfo & {
  id: string;
  version: number;
  position: number;
  uploadedAt: string;
};
export type LessonDetail = Lesson & {
  attachments: [Attachment, Attachment];
  photoUploads?: boolean;
  photos?: TrainingPhoto[];
};
export type PhotoDetail = LessonDetail & { photoUploads: true; photos: TrainingPhoto[] };

export const photoLimit = 3;
export const byteLimit = 512 * 1024;

function validName(name: string, mime: string) {
  if (typeof name !== "string" || !name || name.trim() !== name || Array.from(name).length > 128) return false;
  if (/[/\\\p{C}\p{Z}]/u.test(name.replaceAll(" ", "")) || /^[a-z]:/i.test(name)) return false;
  if (mime === "image/png") return /^.+\.png$/i.test(name);
  return mime === "image/jpeg" && /^.+\.jpe?g$/i.test(name);
}

function signature(bytes: Uint8Array): ImageInfo["mime"] | undefined {
  if (
    bytes.length >= 45 &&
    [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((n, i) => bytes[i] === n) &&
    [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130].every((n, i) => bytes[bytes.length - 12 + i] === n)
  )
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217)
    return "image/jpeg";
}

async function inspect(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!blob.size || blob.size > byteLimit) throw new ApiError("请选择非空图片，每张不超过 512 KiB。", 400);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  const mime = signature(bytes);
  if (!mime || (blob.type && mime !== blob.type) || bytes.length !== blob.size)
    throw new ApiError("图片格式或长度不符，请使用完整的 PNG 或 JPEG 原图。", 400);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  signal.throwIfAborted();
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { bytes, mime, sha256 } as const;
}

// 只对原始字节做 Base64 编码，不重绘、压缩或删除图片信息。
export async function prepareOriginal(file: File, signal: AbortSignal): Promise<SelectedPhoto> {
  const { bytes, mime, sha256 } = await inspect(file, signal);
  if (!validName(file.name.trim(), mime) || /[\p{C}\p{Z}]/u.test(file.name.replaceAll(" ", "")))
    throw new ApiError("请使用不含路径的文件名，长度不超过 128 个字符，扩展名须与图片格式相符。", 400);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name: file.name, size: bytes.length, mime, sha256, dataUrl: `data:${mime};base64,${btoa(binary)}` };
}

export async function verifyOriginal(blob: Blob, photo: TrainingPhoto, signal: AbortSignal) {
  if (blob.size !== photo.size || blob.type !== photo.mime) throw new ApiError("原图格式或字节数与培训记录不符。", 409);
  const { sha256 } = await inspect(blob, signal);
  if (sha256 !== photo.sha256) throw new ApiError("原图摘要与培训记录不符。", 409);
  return blob;
}

const fields = [
  "stationId",
  "id",
  "date",
  "project",
  "title",
  "owner",
  "content",
  "attendees",
  "assessment",
  "status",
] as const;

function materialIs(file: Attachment | undefined, mime: string) {
  return file?.mime === mime && typeof file.base64 === "string" && !!file.base64;
}

export function matchesLesson(item: LessonDetail | null | undefined, record: Lesson) {
  const files = item?.attachments;
  return (
    !!item &&
    fields.every((field) => item[field] === record[field]) &&
    Number.isSafeInteger(item.version) &&
    item.version > 0 &&
    Array.isArray(files) &&
    files.length === 2 &&
    materialIs(files[0], "image/svg+xml") &&
    materialIs(files[1], "application/pdf")
  );
}

export function hasPhotoList(item: LessonDetail): item is PhotoDetail {
  if (item.photoUploads !== true || !Array.isArray(item.photos)) return false;
  const ids = new Set<string>();
  let previous: TrainingPhoto | undefined;
  for (const photo of item.photos) {
    if (
      !photo ||
      typeof photo.id !== "string" ||
      !/^[a-f0-9]{32}$/.test(photo.id) ||
      ids.has(photo.id) ||
      !validName(photo.name, photo.mime) ||
      !Number.isSafeInteger(photo.size) ||
      photo.size < 1 ||
      photo.size > byteLimit ||
      typeof photo.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(photo.sha256) ||
      !Number.isSafeInteger(photo.version) ||
      photo.version < 2 ||
      photo.version > item.version ||
      typeof photo.uploadedAt !== "string" ||
      !Number.isFinite(Date.parse(photo.uploadedAt)) ||
      (photo.version === item.version && photo.uploadedAt !== item.updatedAt)
    )
      return false;
    if (previous && photo.version === previous.version) {
      if (
        photo.position !== previous.position + 1 ||
        photo.position > photoLimit ||
        photo.uploadedAt !== previous.uploadedAt
      )
        return false;
    } else if (photo.position !== 1 || (previous && photo.version < previous.version)) return false;
    ids.add(photo.id);
    previous = photo;
  }
  return true;
}

export function sameOriginal(a: TrainingPhoto, b: TrainingPhoto) {
  return (
    a.id === b.id &&
    a.version === b.version &&
    a.position === b.position &&
    a.name === b.name &&
    a.mime === b.mime &&
    a.size === b.size &&
    a.sha256 === b.sha256 &&
    a.uploadedAt === b.uploadedAt
  );
}

// 比较上次详情的已存原图，再按版本和轮内位置逐张核对，不能按同名文件查找。
export function matchesAppend(before: PhotoDetail, selected: SelectedPhoto[], next: LessonDetail): next is PhotoDetail {
  if (
    !selected.length ||
    selected.length > photoLimit ||
    !matchesLesson(next, before) ||
    next.version !== before.version + 1 ||
    !hasPhotoList(next) ||
    next.photos.length !== before.photos.length + selected.length ||
    !before.photos.every((old, index) => sameOriginal(old, next.photos[index]))
  )
    return false;
  return selected.every((file, index) => {
    const row = next.photos[before.photos.length + index];
    return (
      row.version === next.version &&
      row.position === index + 1 &&
      row.name === file.name.trim() &&
      row.mime === file.mime &&
      row.size === file.size &&
      row.sha256 === file.sha256
    );
  });
}
