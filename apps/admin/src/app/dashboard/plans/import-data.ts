import { ApiError, download, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { dateProblem, matchesPeriod, type PlannedTask } from "./plan-dates";

export type ImportReport = {
  stationId: string;
  total: number;
  valid: number;
  invalid: number;
  duplicates: number;
  previewId: string | null;
  rows: {
    line: number;
    stationId: string;
    planId: string;
    planVersion: number | null;
    currentVersion: number | null;
    planName: string;
    itemCount: number;
    startDate: string;
    endDate: string;
    errors: string[];
  }[];
};

export type CheckedImport = { csv: string; report: ImportReport; requestId: string };

async function readCsv(file: File) {
  if (!file.name.toLowerCase().endsWith(".csv")) throw new ApiError("请选择 CSV 文件。", 400);
  if (file.size > 16 * 1024) throw new ApiError("文件超过 16 KiB，请拆分后重新预检。", 400);
  let csv: string;
  try {
    csv = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
  } catch {
    throw new ApiError("读取失败，请检查文件并另存为 UTF-8 编码的 CSV。", 400);
  }
  if (!csv.trim()) throw new ApiError("文件为空，请填写样表后重新选择。", 400);
  return csv;
}

async function withImport<T>(role: Role, site: string, run: (path: string) => Promise<T>) {
  if (role !== "operator") throw new ApiError("仅运行员可导入巡检任务。", 403);
  try {
    return await run(stationPath(site, "tasks/import"));
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
      throw new ApiError("当前服务暂不支持导入，请在巡检方案中逐单生成。", error.status);
    }
    throw error;
  }
}

export function downloadTemplate(role: Role, site: string, signal: AbortSignal) {
  return withImport(role, site, (path) => download(role, path, signal, `巡检派单-${site}（虚构样表）.csv`));
}

function verifyReport(report: ImportReport, site: string) {
  if ("tasks" in report) throw new ApiError("预检返回了任务，请先核对巡检任务，避免重复派单。", 409);
  if (report.stationId !== site) throw new ApiError("预检结果与当前电站不符，请重新预检。", 403);
  const { rows, total, valid, invalid, duplicates, previewId } = report;
  const seen = new Set<string>();
  if (
    !Array.isArray(rows) ||
    total !== rows.length ||
    total < 1 ||
    total > 20 ||
    rows.some((row) => !Array.isArray(row.errors) || !row.errors.every((error) => typeof error === "string")) ||
    invalid !== rows.filter((row) => row.errors.length > 0).length ||
    valid !== total - invalid ||
    !Number.isInteger(duplicates) ||
    duplicates < 0 ||
    duplicates > invalid ||
    (!invalid && (typeof previewId !== "string" || !previewId.trim()))
  ) {
    throw new ApiError("无法核对预检行数或结果，请重新选择样表。", 400);
  }
  for (const row of rows) {
    if (row.errors.length) continue;
    const key = `${row.planId}/${row.startDate}/${row.endDate}`;
    if (!row.startDate || !row.endDate || dateProblem(row.startDate, row.endDate))
      throw new ApiError(`第 ${row.line} 行计划起止日期无效，请核对后重新预检。`, 400);
    if (
      row.stationId !== site ||
      !row.planId ||
      !Number.isInteger(row.planVersion) ||
      row.planVersion === null ||
      row.planVersion < 1 ||
      row.planVersion !== row.currentVersion ||
      !Number.isInteger(row.itemCount) ||
      row.itemCount < 1 ||
      seen.has(key)
    ) {
      throw new ApiError(`第 ${row.line} 行与本站方案不符或计划重复，请重新预检。`, 400);
    }
    seen.add(key);
  }
}

export function previewImport(role: Role, site: string, file: File, signal: AbortSignal) {
  return withImport(role, site, async (path): Promise<CheckedImport> => {
    const csv = await readCsv(file);
    signal.throwIfAborted();
    const report = await jsonRequest<ImportReport>(role, path, signal, {
      method: "POST",
      body: { preview: true, csv },
    });
    verifyReport(report, site);
    // Keep the same request identifier and original text for all retries of this preview.
    return { csv, report, requestId: report.invalid ? "" : crypto.randomUUID() };
  });
}

export function confirmImport(role: Role, site: string, checked: CheckedImport, signal: AbortSignal) {
  return withImport(role, site, async (path) => {
    const { report, csv, requestId } = checked;
    if (report.stationId !== site || report.invalid || !requestId || !report.previewId)
      throw new ApiError("请重新预检本站样表。", 409);
    const { tasks } = await jsonRequest<{ tasks: PlannedTask[] }>(role, path, signal, {
      method: "POST",
      body: { preview: false, csv, previewId: report.previewId, requestId },
    });
    if (
      !Array.isArray(tasks) ||
      tasks.length !== report.total ||
      new Set(tasks.map((task) => task.id)).size !== report.total
    ) {
      throw new ApiError("派单回执与预检结果不符，请核对巡检任务，避免重新导入。", 502);
    }
    for (const [index, task] of tasks.entries()) {
      const row = report.rows[index];
      if (
        typeof task.id !== "string" ||
        !task.id.trim() ||
        task.stationId !== site ||
        task.planId !== row.planId ||
        task.planVersion !== row.planVersion ||
        !matchesPeriod(task, row.startDate, row.endDate) ||
        task.inspectionItems?.length !== row.itemCount
      ) {
        throw new ApiError(
          `第 ${row.line} 行派单回执与预检结果不符，请核对巡检任务的方案、起止日期和项目，避免重新导入。`,
          502,
        );
      }
    }
    return tasks;
  });
}
