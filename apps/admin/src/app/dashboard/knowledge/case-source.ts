import type { Detail } from "../defects/defects";
import type { KnowledgeCase } from "./case-info";

export function duration(seconds?: number | null) {
  if (seconds == null || !Number.isSafeInteger(seconds) || seconds < 0) return "未记录";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return [hours && `${hours} 小时`, minutes && `${minutes} 分`, (rest || !seconds) && `${rest} 秒`]
    .filter(Boolean)
    .join(" ");
}

export function matchesCase(row: KnowledgeCase, stationId: string, id: string, manage: boolean) {
  return row.stationId === stationId && row.id === id && Boolean(id.trim()) && (manage || row.shared === true);
}

export function hasOriginal(row: KnowledgeCase) {
  return (
    row.source === "defect" &&
    row.sourceVersion != null &&
    Number.isSafeInteger(row.sourceVersion) &&
    row.sourceVersion >= 3 &&
    Number.isSafeInteger(row.version) &&
    row.version >= 0
  );
}

// 展开时重新核对共享版本。撤销后重发即使来源相同，仍需重新打开案例。
export function samePublication(row: KnowledgeCase, current: KnowledgeCase, stationId: string, manage: boolean) {
  return (
    matchesCase(current, stationId, row.id, manage) &&
    row.stationId === stationId &&
    hasOriginal(row) &&
    current.source === "defect" &&
    current.sourceVersion === row.sourceVersion &&
    current.version === row.version &&
    current.shared === row.shared &&
    current.deviceId === row.deviceId &&
    current.archivedAt === row.archivedAt &&
    current.recoveredAt === row.recoveredAt &&
    current.result === row.result
  );
}

// 仅取本次归档紧邻的提交。此前进展、被退回的提交都保留在原单的时间线里。
export function finalSubmission(row: KnowledgeCase, order: Detail) {
  if (
    !hasOriginal(row) ||
    order.stationId !== row.stationId ||
    order.id !== row.id ||
    order.deviceId !== row.deviceId ||
    order.version !== row.sourceVersion ||
    order.status !== "archived" ||
    order.result !== row.result ||
    !row.archivedAt ||
    (row.recoveredAt !== undefined && row.recoveredAt !== order.recoveredAt) ||
    !Array.isArray(order.history)
  )
    return;

  const submit = order.history.at(-2);
  const archive = order.history.at(-1);
  if (
    archive?.action !== "archive" ||
    archive.status !== "archived" ||
    archive.version !== order.version ||
    archive.at !== row.archivedAt ||
    submit?.action !== "submit" ||
    submit.status !== "submitted" ||
    submit.version !== order.version - 1 ||
    (row.recoveredAt !== undefined && row.recoveredAt !== submit.recoveredAt) ||
    submit.note !== row.result
  )
    return;
  return submit;
}
