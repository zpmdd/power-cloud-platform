import { ApiError, isSnapshot } from "@/lib/api";

const suffix = { "text/plain": ".txt", "image/png": ".png", "image/jpeg": ".jpg" } as const;
const maxBytes = 512 * 1024;

type Source = { stationId: string; deviceId: string; registerVersion: number; version: number };
type Original = Source & { requestId: string; name: string; mime: keyof typeof suffix; size: number; sha256: string };
export type Attachment = Original & { id: string; uploadedAt: string; role: "operator" };
export type Manifest = Source & { items: Attachment[] };
export type Selection = Original & { dataUrl: string };

function format(name: string) {
  if (
    typeof name !== "string" ||
    name.trim() !== name ||
    Array.from(name).length > 128 ||
    /[/\\\p{C}\p{Z}]/u.test(name.replaceAll(" ", "")) ||
    /^[a-z]:/i.test(name)
  )
    return;
  if (/^.+\.txt$/i.test(name)) return "text/plain";
  if (/^.+\.png$/i.test(name)) return "image/png";
  if (/^.+\.jpe?g$/i.test(name)) return "image/jpeg";
}

function identifier(value: string) {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

function valid(item: Attachment | null, source: Source): item is Attachment {
  return (
    !!item &&
    item.stationId === source.stationId &&
    item.deviceId === source.deviceId &&
    identifier(item.id) &&
    identifier(item.requestId) &&
    item.role === "operator" &&
    Number.isSafeInteger(item.registerVersion) &&
    item.registerVersion > 0 &&
    item.registerVersion <= source.registerVersion &&
    Number.isSafeInteger(item.version) &&
    item.version > 0 &&
    !!item.mime &&
    format(item.name) === item.mime &&
    Number.isSafeInteger(item.size) &&
    item.size > 0 &&
    item.size <= maxBytes &&
    isSnapshot(item.sha256) &&
    typeof item.uploadedAt === "string" &&
    Number.isFinite(Date.parse(item.uploadedAt)) &&
    !("dataUrl" in item) &&
    !("content" in item)
  );
}

function sameEntry(a: Attachment, b: Attachment) {
  return (
    a.id === b.id &&
    a.uploadedAt === b.uploadedAt &&
    a.requestId === b.requestId &&
    a.registerVersion === b.registerVersion &&
    a.version === b.version &&
    a.name === b.name &&
    a.mime === b.mime &&
    a.size === b.size &&
    a.sha256 === b.sha256
  );
}

// 只允许追加。后续修订台账不会改变已存原件的登记版本。
export function checkedManifest(list: Manifest | null, source: Omit<Source, "version">, previous?: Manifest) {
  const invalid = new ApiError("清单与本站设备、登记版本或附件序号不符，请刷新核对。", 409);
  if (
    !list ||
    list.stationId !== source.stationId ||
    list.deviceId !== source.deviceId ||
    !Number.isSafeInteger(list.registerVersion) ||
    list.registerVersion < (previous?.registerVersion ?? source.registerVersion) ||
    !Array.isArray(list.items) ||
    list.items.length !== list.version ||
    list.version < (previous?.version ?? 0)
  )
    throw invalid;
  const ids = new Set<string>();
  const requests = new Set<string>();
  for (const [index, item] of list.items.entries()) {
    const old = previous?.items[index];
    if (
      !valid(item, list) ||
      item.version !== index + 1 ||
      ids.has(item.id) ||
      requests.has(item.requestId) ||
      (old && !sameEntry(old, item))
    )
      throw invalid;
    ids.add(item.id);
    requests.add(item.requestId);
  }
  return list;
}

export function checkedReceipt(item: Attachment | null, file: Selection) {
  if (
    !valid(item, file) ||
    item.requestId !== file.requestId ||
    item.registerVersion !== file.registerVersion ||
    item.version !== file.version + 1 ||
    item.name !== file.name ||
    item.mime !== file.mime ||
    item.size !== file.size ||
    item.sha256 !== file.sha256
  ) {
    throw new ApiError("保存回执与所选原件或版本不一致。", 409);
  }
  return item;
}

// 同名、同内容均不代表同一笔追加。未知结果只按本次请求号回查。
export function findSaved(list: Manifest, file: Selection, receipt?: Attachment) {
  const saved = list.items.find((item) => item.requestId === file.requestId);
  if (receipt && (!saved || !sameEntry(receipt, saved))) throw new ApiError("清单与保存回执不一致。", 409);
  return saved && checkedReceipt(saved, file);
}

export function uploadBody({ registerVersion, version, requestId, name, dataUrl }: Selection) {
  return { registerVersion, version, requestId, name, dataUrl };
}

function matchesMime(type: string, mime: Original["mime"]) {
  return mime === "text/plain" ? /^text\/plain(?:;\s*charset=utf-8)?$/i.test(type) : type === mime;
}

function validBytes(bytes: Uint8Array, mime: Original["mime"]) {
  if (mime === "image/png") {
    return (
      bytes.length >= 45 &&
      [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82].every((v, i) => bytes[i] === v) &&
      [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130].every((v, i) => bytes[bytes.length - 12 + i] === v)
    );
  }
  if (mime === "image/jpeg")
    return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return !!text && !/[\p{Cc}\uFEFF]/u.test(text.replaceAll(/[\t\n\r]/g, ""));
  } catch {
    return false;
  }
}

async function inspect(blob: Blob, mime: Original["mime"], signal: AbortSignal) {
  signal.throwIfAborted();
  if (!blob.size || blob.size > maxBytes) throw new ApiError("单份资料不能为空或超过 512 KiB。", 400);
  const buffer = await blob.arrayBuffer().catch(() => {
    throw new ApiError("无法读取原件，请检查文件后再试。", 400);
  });
  const bytes = new Uint8Array(buffer);
  signal.throwIfAborted();
  if (bytes.length !== blob.size || !validBytes(bytes, mime)) {
    throw new ApiError("文件内容与格式不符，请使用完整的 PNG、JPEG 或非空 UTF-8 纯文本。", 400);
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  signal.throwIfAborted();
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return { bytes, sha256 };
}

export async function prepareFile(file: File, source: Source, signal: AbortSignal): Promise<Selection> {
  const mime = format(file.name);
  if (!mime || (file.type && !matchesMime(file.type, mime))) {
    throw new ApiError(
      "请使用匹配格式的 .png、.jpg、.jpeg 或 .txt 原名，最多 128 字，不含路径、控制字符和首尾空白。",
      400,
    );
  }
  const { bytes, sha256 } = await inspect(file, mime, signal);
  const { stationId, deviceId, registerVersion, version } = source;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return {
    stationId,
    deviceId,
    registerVersion,
    version,
    name: file.name,
    size: file.size,
    mime,
    sha256,
    requestId: crypto.randomUUID().replaceAll("-", ""),
    dataUrl: `data:${mime};base64,${btoa(binary)}`,
  };
}

export async function verifiedDownload(blob: Blob, item: Attachment, signal: AbortSignal) {
  if (blob.size !== item.size || !matchesMime(blob.type, item.mime))
    throw new ApiError("原件格式或字节数与清单不符，请刷新核对。", 409);
  const { sha256 } = await inspect(blob, item.mime, signal);
  if (sha256 !== item.sha256) throw new ApiError("原件摘要与清单不符，请刷新核对。", 409);
  return `电力云平台-设备资料-${item.id}${suffix[item.mime]}`;
}
