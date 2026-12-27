import type { Hazard } from "./safety";

export const dateLabels = {
  foundFrom: "发现起始日期",
  foundTo: "发现结束日期",
  closedFrom: "复查销号起始日期",
  closedTo: "复查销号结束日期",
};

// 空串表示不限，null 表示原生日期框尚未填完整，不能按不限处理。
export type HazardFilters = Record<keyof typeof dateLabels, string | null> & {
  location: string;
  owner: string;
};

export const emptyHazardFilters: HazardFilters = {
  foundFrom: "",
  foundTo: "",
  closedFrom: "",
  closedTo: "",
  location: "",
  owner: "",
};

export function validDay(day: string | null) {
  if (!day || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

// 与站内接口一致，带偏移的动作换算到东八区，未带偏移的历史值按东八区读取。
function localTime(value?: string | null) {
  if (typeof value !== "string" || !validDay(value.slice(0, 10))) return "";
  if (value.length === 10) return value;
  if (!/^[T ](?:[01]\d|2[0-3]):/.test(value.slice(10))) return "";
  const input = value.replace(" ", "T");
  const ms = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(input) ? input : `${input}+08:00`);
  if (!Number.isFinite(ms)) return "";
  const local = new Date(ms + 8 * 3600000).toISOString();
  return local.slice(0, 19).replace("T", " ");
}

export function closedTime(row: Hazard) {
  return row.status === "archived" ? localTime(row.archivedAt) : "";
}

export function completionTime(row: { completedAt?: string }) {
  const value = localTime(row.completedAt);
  return value.length === 19 ? value : "";
}

export function lastSubmission(row: Hazard) {
  if (!Array.isArray(row.history)) return "";
  return localTime(row.history.findLast((entry) => entry.action === "submit")?.at);
}

export function hazardFilterError(filters: HazardFilters, keyword: string) {
  for (const key of Object.keys(dateLabels) as (keyof typeof dateLabels)[]) {
    const day = filters[key];
    if (day !== "" && !validDay(day)) return `请填写有效的${dateLabels[key]}，年份限 1000 至 9999。`;
  }
  const { foundFrom, foundTo, closedFrom, closedTo, location, owner } = filters;
  if (foundFrom && foundTo && foundFrom > foundTo) return "发现起始日期不能晚于结束日期。";
  if (closedFrom && closedTo && closedFrom > closedTo) return "复查销号起始日期不能晚于结束日期。";
  if (keyword && !keyword.trim()) return "搜索关键词不能只含空白。";
  if (location && !location.trim()) return "隐患位置不能只含空白。";
  if ([...location.trim()].length > 1000) return "隐患位置最多 1000 个字符。";
  if ([...owner].length > 1000) return "当前责任人全名最多 1000 个字符。";
  return "";
}

function contains(text: string | undefined, part: string) {
  return text?.toUpperCase().toLowerCase().includes(part.toUpperCase().toLowerCase());
}

export function matchesHazard(row: Hazard, filters: HazardFilters, keyword: string) {
  const { foundFrom, foundTo, closedFrom, closedTo, location, owner } = filters;
  if (owner && row.owner !== owner) return false;
  if (location && !contains(row.location, location.trim())) return false;
  if (foundFrom || foundTo) {
    if (!validDay(row.foundDate)) return false;
    if ((foundFrom && row.foundDate < foundFrom) || (foundTo && row.foundDate > foundTo)) return false;
  }
  if (closedFrom || closedTo) {
    const day = closedTime(row).slice(0, 10);
    if (!day || (closedFrom && day < closedFrom) || (closedTo && day > closedTo)) return false;
  }
  return (
    !keyword ||
    [row.id, row.project, row.location, row.description, row.owner, row.rectification].some((value) =>
      contains(value, keyword),
    )
  );
}
