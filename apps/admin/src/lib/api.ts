import type { Role } from "./power";

const base = process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:8100/api";

export const stationPath = (id: string, resource: string) => `/stations/${encodeURIComponent(id)}/${resource}`;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof DOMException && error.name === "TimeoutError") return "请求超时，请刷新核对最新数据。";
  return "暂时无法连接本地服务，请检查服务状态后重试。";
}

type Change = { method: "POST" | "PUT"; body: Record<string, unknown> };

async function request(role: Role, path: string, signal: AbortSignal, change?: Change) {
  const headers = new Headers({ "X-Demo-Role": role });
  if (change) headers.set("Content-Type", "application/json");
  const response = await fetch(base + path, {
    method: change?.method ?? "GET",
    cache: "no-store",
    headers,
    body: change ? JSON.stringify(change.body) : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.error ?? `请求失败（${response.status}）`, response.status);
  }
  return response;
}

export async function jsonRequest<T>(role: Role, path: string, signal: AbortSignal, change?: Change): Promise<T> {
  const response = await request(role, path, signal, change);
  return response.json();
}

export async function fetchFile(role: Role, path: string, signal: AbortSignal) {
  const response = await request(role, path, signal);
  return response.blob();
}

export async function download(role: Role, path: string, signal: AbortSignal, filename: string) {
  const blob = await fetchFile(role, path, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
