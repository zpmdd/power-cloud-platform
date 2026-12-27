import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { type ProductionTask, planPath, type Schedule } from "./production";

export type ImportReport = {
  stationId: string;
  project?: string;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  previewId: string | null;
  rows: (Schedule & {
    line: number;
    stationId: string;
    planId: string;
    planVersion: number | null;
    currentVersion: number | null;
    planName: string;
    title: string;
    errors: string[];
  })[];
};

export type CheckedImport = { csv: string; report: ImportReport };

export function planExportPath(stationId: string, query: string, category: string, scope?: "all" | "available") {
  const filters = new URLSearchParams();
  if (query.trim()) filters.set("q", query.trim());
  if (category) filters.set("category", category);
  if (scope) filters.set("scope", scope);
  return `${planPath(stationId)}/export${filters.size ? `?${filters}` : ""}`;
}

export function importPath(stationId: string) {
  return stationPath(stationId, "production/dispatch/import");
}

export async function readDispatchFile(file: File) {
  if (!file.name.toLowerCase().endsWith(".csv")) throw new ApiError("请选择 CSV 文件。", 400);
  if (!file.size) throw new ApiError("文件为空，请选择填写好的任务样表。", 400);
  if (file.size > 16 * 1024) throw new ApiError("文件超过 16 KiB，请拆分后再预检。", 400);
  try {
    // Preserve the BOM and line endings. Confirmation must reuse the exact preview text.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch {
    throw new ApiError("无法读取文件，请检查文件并保存为 UTF-8 编码。", 400);
  }
}

export async function previewImport(signal: AbortSignal, role: Role, stationId: string, file: File) {
  const csv = await readDispatchFile(file);
  signal.throwIfAborted();
  const report = await jsonRequest<ImportReport>(role, importPath(stationId), signal, {
    method: "POST",
    body: { csv, preview: true },
  });
  if (
    report.stationId !== stationId ||
    !Array.isArray(report.rows) ||
    report.rows.length !== report.total ||
    report.total < 1 ||
    report.total > 20 ||
    report.valid + report.invalid !== report.total
  ) {
    throw new ApiError("预检结果与本站或行数要求不符，请重新预检。", 400);
  }
  return { csv, report };
}

export function canImport(report: ImportReport, stationId: string) {
  return (
    Boolean(report.previewId) &&
    report.stationId === stationId &&
    report.invalid === 0 &&
    report.duplicates === 0 &&
    report.rows.every(
      (row) =>
        !row.errors.length &&
        row.stationId === stationId &&
        row.planVersion !== null &&
        row.planVersion === row.currentVersion,
    )
  );
}

export async function confirmImport(
  signal: AbortSignal,
  role: Role,
  stationId: string,
  checked: CheckedImport,
  requestId: string,
) {
  const { csv, report } = checked;
  if (!canImport(report, stationId)) throw new ApiError("请先通过本站全部任务的预检。", 400);
  const { tasks } = await jsonRequest<{ tasks: ProductionTask[] }>(role, importPath(stationId), signal, {
    method: "POST",
    body: { csv, preview: false, previewId: report.previewId, requestId, project: report.project },
  });
  if (
    tasks.length !== report.total ||
    new Set(tasks.map((task) => task.id)).size !== report.total ||
    tasks.some((task, index) => {
      const row = report.rows[index];
      return (
        task.stationId !== stationId ||
        (report.project !== undefined && task.project !== report.project) ||
        task.planId !== row.planId ||
        task.planVersion !== row.planVersion ||
        task.startDate !== row.startDate ||
        task.endDate !== row.endDate
      );
    })
  ) {
    throw new ApiError("回执与预检结果不符，请核对本站工单。", 502);
  }
  return tasks;
}
