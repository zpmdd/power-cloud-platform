import type { Item, Summary } from "./history";

export type Report = Omit<Summary, "status" | "id" | "updatedAt"> & {
  stationId: string;
  id: string | null;
  status: Summary["status"] | "pending";
  createdAt?: string | null;
  updatedAt: string | null;
  submittedAt: string | null;
  items: Item[];
};

const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
const present = (value: string | null) => typeof value === "string" && value.trim().length > 0;
// 月检服务使用带时区的 ISO 时间。按时刻比较，兼容相同时间的 UTC 表达。
export function instant(value: string | null | undefined) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))
    return Number.NaN;
  // Date.parse 会把部分不存在的日期移到下月，不能据此认定两个回执相同。
  const date = value.slice(0, 10);
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date || value.slice(11, 13) === "24")
    return Number.NaN;
  return Date.parse(value);
}

export function sameSavedRecord(receipt: Report, current: Report) {
  return !!receipt.id && receipt.id === current.id && instant(receipt.updatedAt) === instant(current.updatedAt);
}

export function matchesReport(
  data: Report | null | undefined,
  stationId: string,
  target: { month?: string; reportId?: string },
): boolean {
  if (
    !data ||
    data.stationId !== stationId ||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(data.month) ||
    (target.month !== undefined && target.month !== data.month) ||
    (target.reportId !== undefined && target.reportId !== data.id) ||
    !present(data.project) ||
    !Number.isSafeInteger(data.templateVersion) ||
    data.templateVersion < 0 ||
    !Array.isArray(data.items) ||
    data.total !== data.items.length
  )
    return false;
  const ids = new Set<string>();
  let filled = 0;
  let issues = 0;
  for (const item of data.items) {
    if (
      !item ||
      !present(item.id) ||
      ids.has(item.id) ||
      !present(item.name) ||
      !positive(item.version) ||
      !present(item.categoryId) ||
      !present(item.category) ||
      !positive(item.categoryVersion) ||
      !["", "ok", "issue"].includes(item.result) ||
      typeof item.note !== "string"
    )
      return false;
    ids.add(item.id);
    if (item.result) filled++;
    if (item.result === "issue") issues++;
  }
  if (data.filled !== filled || data.issues !== issues) return false;
  if (data.status === "pending") {
    return (
      data.id === null &&
      data.version === 0 &&
      data.createdAt == null &&
      data.updatedAt === null &&
      data.submittedAt === null &&
      filled === 0 &&
      data.items.every((item) => !item.note)
    );
  }
  const updated = instant(data.updatedAt);
  if (!data.total || !present(data.id) || !positive(data.version) || !Number.isFinite(updated)) return false;
  if (data.createdAt !== undefined) {
    const created = instant(data.createdAt);
    if (!Number.isFinite(created) || created > updated || (data.version === 1 && created !== updated)) return false;
  }
  if (data.status === "draft") return data.submittedAt === null;
  return data.status === "submitted" && filled === data.total && instant(data.submittedAt) === updated;
}

// 与服务端 str.strip() 保持一致，例如保留正文起始的字节序标记。
export const trimNote = (text: string) =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Python 还会去除 U+001C 到 U+001F 四种分隔符。
  text.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu, "");

export function matchesReceipt(data: Report, before: Report, items: Item[], action: "save" | "submit"): boolean {
  if (
    !matchesReport(data, before.stationId, { month: before.month, reportId: before.id ?? undefined }) ||
    data.status !== (action === "submit" ? "submitted" : "draft") ||
    data.version !== before.version + 1 ||
    (before.id && instant(data.updatedAt) < instant(before.updatedAt)) ||
    (before.createdAt && data.createdAt !== undefined && instant(before.createdAt) !== instant(data.createdAt)) ||
    data.project !== before.project ||
    data.templateVersion !== before.templateVersion ||
    data.total !== items.length
  )
    return false;
  // 续填只发送变动项目，回执仍需包含整张表原有的结果和备注。
  const expected = new Map(items.map((item) => [item.id, item]));
  return data.items.every((item) => {
    const match = expected.get(item.id);
    return (
      match?.name === item.name &&
      match.version === item.version &&
      match.categoryId === item.categoryId &&
      match.category === item.category &&
      match.categoryVersion === item.categoryVersion &&
      match.result === item.result &&
      trimNote(match.note) === item.note
    );
  });
}
