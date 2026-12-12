import type { PhotoRef } from "@/lib/power";

export const maxPhotos = 3;
export const maxPhotoBytes = 512 * 1024;
export type NewPhoto = { name: string; dataUrl: string; size: number };
export type Photo = PhotoRef | NewPhoto;

export function photoPayload(photo: Photo) {
  if ("id" in photo) return { id: photo.id };
  return { name: photo.name, dataUrl: photo.dataUrl };
}

export function supportedImage(mime: string) {
  return mime === "image/png" || mime === "image/jpeg";
}

function drawing(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法在本机处理图片");
  return context;
}

// This sample is created only when explicitly requested. It contains no site or user data.
function sample(index: number) {
  const ctx = drawing(960, 600);
  const sky = ctx.createLinearGradient(0, 0, 0, 360);
  sky.addColorStop(0, "#77bde4");
  sky.addColorStop(1, "#e1f2fb");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 960, 360);
  ctx.fillStyle = "#fff6cc";
  ctx.beginPath();
  ctx.arc(720 - (index % 3) * 120, 120, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#669b88";
  ctx.fillRect(0, 360, 960, 240);
  ctx.save();
  ctx.transform(1, 0, -0.28, 1, 0, 0);
  ctx.fillStyle = "#e7f0f3";
  ctx.fillRect(202, 252, 758, 218);
  for (let x = 0; x < 10; x++) {
    for (let y = 0; y < 4; y++) {
      ctx.fillStyle = (x + y + index) % 3 === 0 ? "#17456b" : "#245988";
      ctx.fillRect(208 + 75 * x, 258 + 52 * y, 71, 49);
    }
  }
  ctx.restore();
  ctx.fillStyle = "#143451";
  ctx.fillRect(0, 512, 960, 88);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 36px sans-serif";
  ctx.fillText(`虚构样例 · 光伏方阵 ${index}`, 40, 568);
  return ctx.canvas;
}

function asDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法读取转码后的图片"));
    reader.readAsDataURL(blob);
  });
}

export async function preparePhoto(index: number, file?: File): Promise<NewPhoto> {
  if (file && !supportedImage(file.type)) throw new Error("请选择 PNG 或 JPEG 图片");
  const source = file ? await createImageBitmap(file) : sample(index);
  try {
    // Re-encode the pixels only. Never submit the original filename or metadata.
    const mime = file?.type ?? "image/png";
    const longest = Math.max(source.width, source.height);
    for (let edge = Math.min(1600, longest); edge > 0; edge = Math.floor(edge * 0.75)) {
      const ratio = edge / longest;
      const ctx = drawing(
        Math.max(1, Math.round(source.width * ratio)),
        Math.max(1, Math.round(source.height * ratio)),
      );
      const { canvas } = ctx;
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.86));
      if (!blob?.size || !supportedImage(blob.type)) throw new Error("图片转码失败");
      if (blob.size <= maxPhotoBytes) {
        const name = `虚构巡检样例-${index}.${blob.type === "image/png" ? "png" : "jpg"}`;
        return { name, dataUrl: await asDataUrl(blob), size: blob.size };
      }
    }
    throw new Error("图片压缩后仍超过 512 KiB");
  } finally {
    if ("close" in source) source.close();
  }
}
