import { ApiError, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";

import { type Hazard, safetyPath } from "./safety";

const fields = ["stationId", "project", "location", "description", "owner", "foundDate", "dueDate"] as const;
type PreviewRow = Pick<Hazard, (typeof fields)[number]> & { line: number; errors: string[] };

export type Preview = {
  stationId: string;
  previewId: string | null;
  total: number;
  valid: number;
  invalid: number;
  rows: PreviewRow[];
};

export type CheckedFile = { csv: string; report: Preview; requestId: string };

export function importPath(stationId: string) {
  return safetyPath(stationId, "hazards/import");
}

async function readCsv(file: File) {
  if (!file.name.toLowerCase().endsWith(".csv")) throw new ApiError("请选择独立隐患 CSV 文件。", 400);
  if (!file.size) throw new ApiError("文件为空，请填写本站隐患样表。", 400);
  if (file.size > 16 * 1024) throw new ApiError("文件超过 16 KiB，请拆分后再预检。", 400);
  try {
    // 保留可选的 BOM，预检和确认使用同一份原文。
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch {
    throw new ApiError("无法读取文件，请保存为 UTF-8 编码的 CSV 后重试。", 400);
  }
}

export async function previewFile(
  role: Role,
  stationId: string,
  file: File,
  signal: AbortSignal,
): Promise<CheckedFile> {
  const csv = await readCsv(file);
  signal.throwIfAborted();
  const report = await jsonRequest<Preview>(role, importPath(stationId), signal, {
    method: "POST",
    body: { csv, preview: true },
  });
  if (
    report.stationId !== stationId ||
    !Array.isArray(report.rows) ||
    report.total < 1 ||
    report.total > 20 ||
    report.rows.length !== report.total ||
    report.rows.some(
      (row) =>
        !Number.isInteger(row.line) ||
        row.line < 2 ||
        fields.some((key) => typeof row[key] !== "string") ||
        !Array.isArray(row.errors) ||
        (!row.errors.length && row.stationId !== stationId),
    ) ||
    report.invalid !== report.rows.filter((row) => row.errors.length > 0).length ||
    report.valid !== report.total - report.invalid ||
    (!report.invalid && !report.previewId)
  ) {
    throw new ApiError("无法核对本站预检结果，请重新预检。", 400);
  }
  return { csv, report, requestId: crypto.randomUUID() };
}

export async function confirmFile(role: Role, stationId: string, checked: CheckedFile, signal: AbortSignal) {
  const { report, csv, requestId } = checked;
  const result = await jsonRequest<{ stationId: string; imported: number; hazards: Hazard[] }>(
    role,
    importPath(stationId),
    signal,
    { method: "POST", body: { csv, preview: false, previewId: report.previewId, requestId } },
  );
  const { hazards } = result;
  if (
    result.stationId !== stationId ||
    result.imported !== report.total ||
    !Array.isArray(hazards) ||
    hazards.length !== report.total ||
    new Set(hazards.map((row) => row.id)).size !== report.total ||
    hazards.some(
      (row, index) =>
        !row.id ||
        row.status !== "registered" ||
        row.inspectionId !== null ||
        row.version !== 1 ||
        fields.some((key) => row[key] !== report.rows[index][key]),
    )
  ) {
    throw new ApiError("登记结果与预检内容不一致，请刷新本站台账核对。", 0);
  }
  return hazards;
}
