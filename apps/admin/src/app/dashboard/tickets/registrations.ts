import type { initialFilters, Ticket } from "./archive-filters";

export type Registration = {
  source: "local";
  stationId: string;
  registrationId: string;
  version: number;
  type: Ticket["type"];
  project: string | null;
  sourceTicketId: string | null;
  title: string;
  fileRef: string;
  note: string | null;
  reason: string | null;
  registeredAt: string;
  at: string;
  role: "operator";
};

export type ArchiveRow = (Ticket & { source?: "archive" }) | Registration;
export type RegistrationList = { stationId: string; items: Registration[] };
export type RegistrationHistory = { current: Registration; versions: Registration[] };
export type Receipt = RegistrationHistory & { requestId: string; savedVersion: number };
export type Draft = Pick<Registration, "type" | "project" | "sourceTicketId" | "title" | "fileRef"> & {
  note: string;
  reason: string;
};

export function archiveOnly(filters: typeof initialFilters) {
  return Boolean(
    filters.status !== "all" ||
      filters.subtype ||
      filters.mode === "month" ||
      filters.mode === "range" ||
      (filters.mode === "completed" && (filters.completedFrom || filters.completedTo)),
  );
}

export function filterRegistrations(rows: Registration[], filters: typeof initialFilters) {
  if (filters.source === "archive" || archiveOnly(filters)) return [];
  const byNumber = filters.mode === "number";
  const term = (byNumber ? filters.number : filters.keyword).trim();
  return rows
    .filter(
      (item) =>
        (filters.type === "all" || filters.type === item.type) &&
        (filters.project === "all" || filters.project === item.project) &&
        (item.registrationId.toLowerCase().includes(term.toLowerCase()) || (!byNumber && item.title.includes(term))),
    )
    .sort(
      (a, b) =>
        Date.parse(b.registeredAt) - Date.parse(a.registeredAt) || a.registrationId.localeCompare(b.registrationId),
    );
}

export function rowKey(item: ArchiveRow) {
  return JSON.stringify(
    item.source === "local"
      ? [item.stationId, item.source, item.registrationId, item.version]
      : [item.stationId, "archive", item.id],
  );
}

function text(value: string, max: number) {
  return typeof value === "string" && !!value.trim() && Array.from(value).length <= max;
}

function validRow(item: Registration | null, stationId: string) {
  return (
    item?.source === "local" &&
    item.stationId === stationId &&
    typeof item.registrationId === "string" &&
    /^R-[0-9a-f]{32}$/.test(item.registrationId) &&
    Number.isSafeInteger(item.version) &&
    item.version > 0 &&
    (item.type === "work" || item.type === "operation") &&
    item.role === "operator" &&
    (item.project === null || text(item.project, 80)) &&
    (item.sourceTicketId === null || (typeof item.sourceTicketId === "string" && !!item.sourceTicketId.trim())) &&
    text(item.title, 120) &&
    text(item.fileRef, 80) &&
    (item.note === null || item.note === "" || text(item.note, 500)) &&
    (item.version === 1
      ? item.reason === null && item.at === item.registeredAt
      : item.reason !== null && text(item.reason, 500)) &&
    typeof item.at === "string" &&
    Number.isFinite(Date.parse(item.at)) &&
    typeof item.registeredAt === "string" &&
    Number.isFinite(Date.parse(item.registeredAt))
  );
}

export function validRegistrations(list: RegistrationList | null, stationId: string) {
  return (
    list?.stationId === stationId &&
    Array.isArray(list.items) &&
    list.items.every((item) => validRow(item, stationId)) &&
    new Set(list.items.map((item) => item.registrationId)).size === list.items.length
  );
}

function sameOrigin(row: Registration, other: Registration | Draft) {
  return row.type === other.type && row.project === other.project && row.sourceTicketId === other.sourceTicketId;
}

export function sameContent(row: Registration, other: Registration | Draft) {
  return row.title === other.title && row.fileRef === other.fileRef && (row.note ?? "") === (other.note ?? "");
}

export function sameVersion(row: Registration | undefined, other: Registration) {
  return (
    !!row &&
    row.stationId === other.stationId &&
    row.registrationId === other.registrationId &&
    row.version === other.version &&
    row.at === other.at &&
    row.registeredAt === other.registeredAt &&
    row.role === other.role &&
    row.reason === other.reason &&
    sameOrigin(row, other) &&
    sameContent(row, other)
  );
}

export function validHistory(data: RegistrationHistory | null, stationId: string, id: string) {
  if (!data) return false;
  const current = data.current;
  return (
    validRow(current, stationId) &&
    current.registrationId === id &&
    Array.isArray(data.versions) &&
    data.versions.length === current.version &&
    data.versions.every(
      (row, i) =>
        validRow(row, stationId) &&
        row.registrationId === id &&
        sameOrigin(row, current) &&
        row.registeredAt === current.registeredAt &&
        row.version === current.version - i,
    ) &&
    sameVersion(data.versions[0], current)
  );
}

// 重读时可能已有后续修订，按版本号定位本次保存及此前各版。
function retainsHistory(latest: RegistrationHistory, previous: RegistrationHistory) {
  return previous.versions.every((row) => sameVersion(latest.versions[latest.current.version - row.version], row));
}

export function matchesReceipt(
  receipt: Receipt | null,
  requestId: string,
  stationId: string,
  draft: Draft,
  before?: RegistrationHistory,
) {
  if (!receipt?.current) return false;
  const id = before?.current.registrationId ?? receipt.current.registrationId;
  const version = (before?.current.version ?? 0) + 1;
  if (
    !id ||
    receipt.requestId !== requestId ||
    receipt.savedVersion !== version ||
    !validHistory(receipt, stationId, id) ||
    (before && !retainsHistory(receipt, before))
  )
    return false;
  const saved = receipt.versions[receipt.current.version - version];
  return (
    !!saved && sameOrigin(saved, draft) && sameContent(saved, draft) && saved.reason === (before ? draft.reason : null)
  );
}

export function matchesReadback(receipt: Receipt, history: RegistrationHistory, list: RegistrationList) {
  const { stationId, registrationId } = receipt.current;
  return (
    validHistory(history, stationId, registrationId) &&
    retainsHistory(history, receipt) &&
    validRegistrations(list, stationId) &&
    sameVersion(
      list.items.find((row) => row.registrationId === registrationId),
      history.current,
    )
  );
}
