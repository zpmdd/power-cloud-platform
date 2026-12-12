import { ApiError } from "@/lib/api";

import type { Batch } from "./register-batches";
import type { RegisterRow } from "./registration";

export type Preview = {
  stationId: string;
  total: number;
  valid: number;
  invalid: number;
  changed: number;
  unchanged: number;
  previewId: string | null;
  rows: { line: number; id: string; assetCode: string; changed: boolean; errors: string[]; nextVersion?: number }[];
};

export type ImportSource = {
  path: "assets/register/import" | "assets/register/import.xlsx";
  content: { csv: string } | { xlsx: string };
  digest: string;
};

function encode(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export async function readSample(file: File, stationId: string, signal: AbortSignal): Promise<ImportSource> {
  signal.throwIfAborted();
  const name = file.name.toLowerCase();
  const excel = name.endsWith(".xlsx");
  if (!excel && !name.endsWith(".csv")) throw new ApiError("请选择 .xlsx 或 .csv 样表。", 400);
  const limit = excel ? 256 : 24;
  if (!file.size || file.size > limit * 1024) throw new ApiError(`文件不能为空或超过 ${limit} KiB。`, 400);
  const bytes = new Uint8Array(
    await file.arrayBuffer().catch(() => {
      throw new ApiError("读取样表失败，请检查文件后重新选择。", 400);
    }),
  );
  signal.throwIfAborted();
  if (bytes.length !== file.size) throw new ApiError("样表读取不完整，请重新选择文件。", 400);
  const encoder = new TextEncoder();
  let content: ImportSource["content"];
  if (excel) {
    if (![80, 75, 3, 4].every((n, i) => bytes[i] === n)) {
      throw new ApiError("无法识别 Excel 工作簿，请另存为 .xlsx 后重试。", 400);
    }
    content = { xlsx: encode(bytes) };
  } else {
    try {
      content = { csv: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
    } catch {
      throw new ApiError("请将 CSV 样表保存为 UTF-8 编码。", 400);
    }
  }
  // 摘要对应实际发出的内容。CSV 延续原来的 UTF-8 解码，工作簿按原始字节核对。
  const prefix = encoder.encode(stationId + (excel ? "\0xlsx\0" : "\0"));
  const raw = "csv" in content ? encoder.encode(content.csv) : bytes;
  const input = new Uint8Array(prefix.length + raw.length);
  input.set(prefix);
  input.set(raw, prefix.length);
  const hash = await crypto.subtle.digest("SHA-256", input);
  signal.throwIfAborted();
  const digest = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
  return { path: excel ? "assets/register/import.xlsx" : "assets/register/import", content, digest };
}

export function checkPreview(report: Preview | null, stationId: string, digest: string) {
  const invalid = new ApiError("预检结果与本站、所选文件或行号不符，请重新选择样表。", 400);
  if (
    report?.stationId !== stationId ||
    !Array.isArray(report.rows) ||
    !report.rows.length ||
    !report.rows.every(Boolean) ||
    report.rows.length > 100 ||
    report.total !== report.rows.length
  )
    throw invalid;
  let previous = 1;
  for (const row of report.rows) {
    if (
      !Number.isSafeInteger(row.line) ||
      row.line <= previous ||
      typeof row.id !== "string" ||
      typeof row.assetCode !== "string" ||
      !Array.isArray(row.errors) ||
      row.errors.some((error) => typeof error !== "string" || !error.trim()) ||
      typeof row.changed !== "boolean" ||
      (row.changed && row.errors.length > 0) ||
      (row.nextVersion !== undefined && (!row.changed || !Number.isSafeInteger(row.nextVersion) || row.nextVersion < 2))
    )
      throw invalid;
    previous = row.line;
  }
  const errors = report.rows.filter((r) => r.errors.length).length;
  const changes = report.rows.filter((r) => r.changed).length;
  if (
    report.invalid !== errors ||
    report.changed !== changes ||
    report.valid !== report.total - errors ||
    report.unchanged !== report.valid - changes ||
    report.previewId !== (changes > 0 && errors === 0 ? digest : null)
  )
    throw invalid;
  return report;
}

// 旧服务只提供 CSV，未返回预期版本。预检后读取最新台账，不使用开窗时可能已过期的列表。
export function legacyPreview(
  report: Preview,
  records: (Pick<RegisterRow, "id" | "stationId" | "version"> | null)[],
): Preview {
  const invalid = new ApiError("无法核对台账版本，请刷新并重新预检。", 409);
  if (!Array.isArray(records)) throw invalid;
  const versions = new Map<string, number>();
  for (const row of records) {
    if (
      row?.stationId !== report.stationId ||
      versions.has(row.id) ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1
    )
      throw invalid;
    versions.set(row.id, row.version);
  }
  const rows = report.rows.map((row) => {
    if (!row.changed) return row;
    const version = versions.get(row.id);
    if (row.nextVersion !== undefined || !version || !Number.isSafeInteger(version + 1)) throw invalid;
    return { ...row, nextVersion: version + 1 };
  });
  return { ...report, rows };
}

// 即使设备、资产编号与原行号相同，只修改备注也会写入新的登记版本。
export function matchesPreview(batch: Batch | null, report: Preview): boolean {
  if (
    !report.previewId ||
    report.invalid ||
    !report.changed ||
    batch?.stationId !== report.stationId ||
    typeof batch.id !== "string" ||
    !/^[0-9a-f]{32}$/.test(batch.id) ||
    batch.role !== "operator" ||
    batch.imported !== report.changed ||
    batch.unchanged !== report.unchanged ||
    batch.total !== report.total ||
    !Array.isArray(batch.rows) ||
    batch.rows.length !== report.changed
  )
    return false;
  const expected = report.rows.filter((row) => row.changed);
  // 服务按原行号升序返回，精确核对每一条，不允许缺行、错行或重复。
  if (expected.length !== batch.rows.length) return false;
  return expected.every((item, index) => {
    const row = batch.rows[index];
    return (
      row?.stationId === report.stationId &&
      item.line === row.line &&
      item.id === row.id &&
      item.assetCode === row.assetCode &&
      item.nextVersion !== undefined &&
      item.nextVersion === row.version
    );
  });
}
