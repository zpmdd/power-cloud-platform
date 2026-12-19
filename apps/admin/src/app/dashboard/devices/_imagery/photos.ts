import { ApiError, fetchFile, stationPath } from "@/lib/api";

import {
  type Case,
  type Channel,
  channelName,
  channels,
  isBatch,
  type Original,
  type Point,
  type Scope,
  validName,
} from "./records";

export type Selected = Omit<Original, "id"> & { dataUrl: string };
export type Pair = Record<Channel, Selected>;
export function position(clientX: number, clientY: number, box: Pick<DOMRect, "left" | "top" | "width" | "height">) {
  return { x: clamp(((clientX - box.left) * 1000) / box.width), y: clamp(((clientY - box.top) * 1000) / box.height) };
}
function clamp(n: number) {
  return Math.min(1000, Math.max(0, Math.round(n)));
}
export function move(point: Point, key: string, step: number): Point | undefined {
  switch (key) {
    case "ArrowLeft":
      return { x: clamp(point.x - step), y: point.y };
    case "ArrowRight":
      return { x: clamp(point.x + step), y: point.y };
    case "ArrowUp":
      return { x: point.x, y: clamp(point.y - step) };
    case "ArrowDown":
      return { x: point.x, y: clamp(point.y + step) };
    default:
      return;
  }
}

async function inspect(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!blob.size || blob.size > 512 * 1024) throw new ApiError("请提供非空图片，每张不超过 512 KiB。", 400);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  const mime = png ? "image/png" : "image/jpeg";
  if ((!png && !jpeg) || (blob.type && blob.type !== mime))
    throw new ApiError("图片格式不符，请使用 PNG 或 JPEG。", 400);
  if (!globalThis.crypto?.subtle) throw new ApiError("当前环境无法核对原图摘要，请使用本机服务。", 400);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
  signal.throwIfAborted();
  if (typeof createImageBitmap === "function") {
    try {
      (await createImageBitmap(blob)).close();
    } catch {
      throw new ApiError("影像无法解码，请检查文件并重试。", 400);
    }
  }
  signal.throwIfAborted();
  return { bytes, sha256, mime } as const;
}

export async function selectImage(file: File, signal: AbortSignal): Promise<Selected> {
  const name = file.name.trim();
  if (!validName(name)) throw new ApiError("请使用 1 至 100 字、不含路径的文件名。", 400);
  const { bytes, sha256, mime } = await inspect(file, signal);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { name, mime, size: bytes.length, sha256, dataUrl: `data:${mime};base64,${btoa(binary)}` };
}

export async function originals(scope: Scope, row: Case, signal: AbortSignal) {
  if (scope.stationId !== row.stationId) throw new ApiError("请重新选择本站的影像记录。", 403);
  const files = row.history.filter(isBatch).flatMap((batch) => channels.map((k) => batch[k]));
  const pairs = await Promise.all(
    files.map(async (ref) => {
      const url = stationPath(scope.stationId, `imagery/${row.id}/photos/${ref.id}`);
      const blob = await fetchFile(scope.role, url, signal);
      if (blob.size !== ref.size || blob.type !== ref.mime || (await inspect(blob, signal)).sha256 !== ref.sha256)
        throw new ApiError(`${ref.name} 的类型、长度或摘要与本单不符，请重新读取。`, 409);
      return [ref.id, blob] as const;
    }),
  );
  return new Map(pairs);
}

export function objectUrls(blobs: Map<string, Blob>, signal: AbortSignal) {
  signal.throwIfAborted();
  const urls = new Map<string, string>();
  signal.addEventListener(
    "abort",
    () => {
      for (const url of urls.values()) URL.revokeObjectURL(url);
    },
    { once: true },
  );
  for (const [key, blob] of blobs) urls.set(key, URL.createObjectURL(blob));
  return urls;
}

// 同一批两个通道共用设备轮廓，色块只用于练习标注。
export async function examples(second: boolean, signal: AbortSignal): Promise<Pair> {
  async function draw(channel: Channel) {
    const canvas = document.createElement("canvas");
    canvas.width = 720;
    canvas.height = 420;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ApiError("无法生成示例，请选择本机虚构图片。", 400);
    const thermal = channel === "thermal";
    const label = `${second ? "复检" : "首批"} · ${channelName[channel]}`;
    ctx.fillStyle = thermal ? "#13132e" : "#eaf1f4";
    ctx.fillRect(0, 0, 720, 420);
    ctx.fillStyle = thermal ? "#322553" : "#173747";
    ctx.fillRect(0, 0, 720, 56);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 23px sans-serif";
    ctx.fillText(`虚构样例   /   ${label}`, 24, 36);
    ctx.fillStyle = thermal ? "#413478" : "#647e8a";
    ctx.fillRect(90, 85, 540, 252);
    ctx.fillRect(72, 338, 576, 14);
    for (let i = 0; i < 4; i++) {
      const x = 102 + i * 132;
      ctx.fillStyle = thermal ? "#654397" : "#c5d7db";
      ctx.fillRect(x, 96, 120, 229);
      ctx.fillStyle = thermal ? "#372963" : "#365469";
      ctx.fillRect(x + 12, 112, 96, 65);
      ctx.fillStyle = thermal ? "#ef8c57" : "#58cabe";
      ctx.fillRect(x + 21, 121, 78, 33);
      for (let j = 0; j < 6; j++) ctx.fillRect(x + 14, 212 + j * 15, 92, 5);
      ctx.fillStyle = thermal ? "#ffb54d" : "#1b6971";
      ctx.beginPath();
      ctx.arc(x + 84, 191, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    const cx = second ? 468 : 450,
      cy = second ? 232 : 217;
    if (thermal) {
      const spot = ctx.createRadialGradient(cx, cy, 1, cx, cy, second ? 51 : 80);
      spot.addColorStop(0, "#fffed5");
      spot.addColorStop(0.28, "#ffd05c");
      spot.addColorStop(0.6, "#fa4269");
      spot.addColorStop(1, "#df107000");
      ctx.fillStyle = spot;
      ctx.fillRect(cx - 82, cy - 82, 164, 164);
    } else {
      ctx.fillStyle = second ? "#cc6840" : "#ce4332";
      ctx.fillRect(cx - 16, cy - 16, 32, 32);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 24px sans-serif";
      ctx.fillText(second ? "B" : "A", cx - 9, cy + 8);
    }
    ctx.fillStyle = thermal ? "#eec9ff" : "#365469";
    ctx.font = "20px sans-serif";
    ctx.fillText("设备示意    /    仅练习图内标记，无测温或定位数据", 86, 393);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new ApiError("示意图生成失败，请重新生成或选图。", 400);
    return selectImage(new File([blob], `虚构${label}.png`, { type: "image/png" }), signal);
  }
  const [visible, thermal] = await Promise.all(channels.map(draw));
  return { visible, thermal };
}
