import { createStore } from "zustand/vanilla";

import { downloadName } from "./download-name";
import { type Role, roles } from "./power";

export const localIdentity = process.env.NEXT_PUBLIC_IDENTITY_MODE === "local";
const configuredBase = process.env.NEXT_PUBLIC_API_BASE;

export function isSnapshot(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function apiBase() {
  if (!localIdentity) return configuredBase ?? "http://127.0.0.1:8100/api";
  if (configuredBase && URL.canParse(configuredBase)) {
    const url = new URL(configuredBase);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/api\/?$/.test(url.pathname)
    ) {
      return `${url.origin}/api`;
    }
  }
  throw new ApiError("请先配置本机账号服务地址。", 0);
}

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

function diagnostic(message: string, response: Response) {
  const id = response.status >= 500 ? response.headers.get("X-Request-Id") : null;
  return id && /^[a-f0-9]{24}$/.test(id) ? `${message}（请求编号 ${id}）` : message;
}

type Change = { method: "POST" | "PUT"; body: Record<string, unknown> };

export type Account = {
  username: string;
  role: Role;
  stations: string[];
  expiresAt: number;
  actorId?: string;
  hiddenPages?: string[];
};
type Identity = { account?: Account; notice?: string };
const identity = createStore<Identity>(() => ({}));
export const identityState: Pick<typeof identity, "getState" | "getInitialState" | "subscribe"> = identity;

// The credential never enters the UI store or a persisted dashboard selection.
let active: { token: string; controller: AbortController } | undefined;
const expired = "登录已失效，请重新登录。";

function clearSession(notice?: string) {
  const session = active;
  active = undefined;
  session?.controller.abort();
  identity.setState({ notice }, true);
}

export function checkExpiry() {
  const { account } = identity.getState();
  if (account && account.expiresAt <= Date.now()) clearSession(expired);
}

// 只公开会话结束信号。相同账号重新登录也会得到新的信号。
export function sessionSignal() {
  if (!localIdentity) return undefined;
  return active?.controller.signal ?? AbortSignal.abort();
}

// 比对准备操作时的身份。两个旧参数即使彼此匹配，也不能沿用另一个人的登录会话。
export function requireCurrentActor(
  scope: { role: Role; stationId: string; actorId: string | null | undefined },
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!localIdentity) return;
  checkExpiry();
  const account = identity.getState().account;
  if (
    !account?.actorId ||
    account.actorId !== scope.actorId ||
    account.role !== scope.role ||
    !account.stations.includes(scope.stationId)
  )
    throw new ApiError("当前账号或站点授权已变化，请重新读取本站记录。", 403);
}

function send(path: string, headers: Headers, signal: AbortSignal, change?: Change) {
  if (change) headers.set("Content-Type", "application/json");
  return fetch(apiBase() + path, {
    ...(localIdentity && { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" }),
    method: change?.method ?? "GET",
    cache: "no-store",
    headers,
    body: change ? JSON.stringify(change.body) : undefined,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
}

export async function login(username: string, password: string, signal: AbortSignal) {
  if (!localIdentity || active) throw new ApiError("当前无法登录。", 400);
  const response = await send("/login", new Headers(), signal, { method: "POST", body: { username, password } });
  if (!response.ok) {
    const message = [400, 401, 403].includes(response.status)
      ? "账号或密码有误，请重新输入。"
      : "本机登录服务暂不可用，请稍后重试。";
    throw new ApiError(diagnostic(message, response), response.status);
  }
  const data = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (
    typeof data?.token !== "string" ||
    !/^[a-zA-Z0-9._~+/-]+=*$/.test(data.token) ||
    typeof data.username !== "string" ||
    !data.username.trim() ||
    typeof data.role !== "string" ||
    !Object.hasOwn(roles, data.role) ||
    !Array.isArray(data.stations) ||
    !data.stations.every((id: unknown) => typeof id === "string" && id.length > 0) ||
    (data.hiddenPages !== undefined &&
      (!Array.isArray(data.hiddenPages) ||
        !data.hiddenPages.every((id: unknown) => typeof id === "string" && /^[a-z]+$/.test(id)) ||
        new Set(data.hiddenPages).size !== data.hiddenPages.length)) ||
    typeof data.expiresAt !== "string" ||
    !(Date.parse(data.expiresAt) > Date.now())
  ) {
    throw new ApiError("登录信息无效，请重新登录。", 401);
  }
  const { token, username: name, role, stations, expiresAt } = data;
  const account: Account = { username: name, role, stations, expiresAt: Date.parse(expiresAt) };
  // Used only to match the account to activity records. Older services omit this field.
  if (typeof data.actorId === "string" && /^[0-9a-f]{32}$/.test(data.actorId)) account.actorId = data.actorId;
  if (data.hiddenPages?.length) account.hiddenPages = data.hiddenPages;
  active = { token, controller: new AbortController() };
  identity.setState({ account }, true);
}

function bearer(token: string) {
  return new Headers({ Authorization: `Bearer ${token}` });
}

export async function logout() {
  if (!active) return;
  const headers = bearer(active.token);
  clearSession();
  const signedOut = identity.getState();
  try {
    const response = await send("/logout", headers, new AbortController().signal, { method: "POST", body: {} });
    if (response.status === 401 || (response.ok && (await response.json()).ok === true)) return;
  } catch {
    // Local logout is final even if the account service cannot confirm revocation.
  }
  if (identity.getState() === signedOut) identity.setState({ notice: "本页已退出，服务端注销结果未确认。" });
}

async function request(role: Role, path: string, signal: AbortSignal, change?: Change) {
  signal.throwIfAborted();
  checkExpiry();
  const session = active;
  if (localIdentity && !session) throw new ApiError(expired, 401);
  const headers = session ? bearer(session.token) : new Headers({ "X-Demo-Role": role });
  const lifetime = session ? AbortSignal.any([signal, session.controller.signal]) : signal;
  const response = await send(path, headers, lifetime, change);
  lifetime.throwIfAborted();
  if (session && response.status === 401) {
    clearSession(expired);
    throw new ApiError(expired, 401);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    lifetime.throwIfAborted();
    const message = typeof body?.error === "string" ? body.error : `请求失败（${response.status}）`;
    throw new ApiError(diagnostic(message, response), response.status);
  }
  return { response, lifetime };
}

export async function jsonRequest<T>(role: Role, path: string, signal: AbortSignal, change?: Change): Promise<T> {
  const { response, lifetime } = await request(role, path, signal, change);
  const data = await response.json();
  lifetime.throwIfAborted();
  return data;
}

export async function fetchFile(role: Role, path: string, signal: AbortSignal, expectedSha256?: string) {
  if (expectedSha256 !== undefined && !isSnapshot(expectedSha256))
    throw new ApiError("清单中的文件校验信息无效，请重新查询。", 502);
  const { response, lifetime } = await request(role, path, signal);
  const file = await response.blob();
  lifetime.throwIfAborted();
  const expected = response.headers.get("Content-Digest");
  if (expected === null && expectedSha256 !== undefined) throw new ApiError("下载文件缺少校验信息，请重新查询。", 502);
  if (expected === null && file.type === "application/zip") {
    throw new ApiError("报告压缩包缺少校验信息，请重新查询后下载。", 502);
  }
  if (expected !== null) {
    const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    lifetime.throwIfAborted();
    const bytes = new Uint8Array(hash);
    const actual = btoa(String.fromCharCode(...bytes));
    if (expected !== `sha-256=:${actual}:`) {
      throw new ApiError("下载内容与本次响应不符，请刷新后重试。", 502);
    }
    if (
      expectedSha256 !== undefined &&
      Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") !== expectedSha256
    )
      throw new ApiError("下载文件与当前清单不符，请重新查询后下载。", 502);
  }
  return file;
}

export async function download(role: Role, path: string, signal: AbortSignal, filename: string, attachment = false) {
  const blob = await fetchFile(role, path, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = downloadName(filename, attachment);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
