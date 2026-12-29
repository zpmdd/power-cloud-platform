import { stripServiceText } from "@/lib/service-text";

import { runStates } from "./register-operating";
import { type DraftSource, newDeviceFields } from "./register-rows";

export { runStates };

export const manualTextFields = [
  ["name", "设备名称", 80, true],
  ["type", "设备类型", 40, true],
  ["model", "设备型号", 80, false],
  ["manufacturer", "厂家", 80, false],
  ["bayCode", "设备间隔编码", 64, false],
  ["organization", "运维单位", 80, false],
  ["assetCode", "内部资产编号", 64, true],
  ["rated", "额定容量（含单位）", 32, false],
] as const;

type ManualValues = Record<(typeof manualTextFields)[number][0], string> & {
  runState: (typeof runStates)[number];
  stoppedOn?: string;
  quantity: number | null;
};

export type ManualRow = ManualValues & {
  source: "manual";
  stationId: string;
  id: string;
  version: number;
  at: string;
  role: "operator";
  retirement?: { beforeVersion: number; reason: string };
};

export type Draft = { copy?: DraftSource; edit?: ManualRow };

export function manualFields({ copy, edit }: Draft): ManualValues {
  const fields = newDeviceFields(edit ?? copy ?? null);
  return {
    name: fields.设备名称,
    type: fields.设备类型,
    model: fields.设备型号,
    manufacturer: fields.厂家,
    organization: fields.运维单位,
    rated: fields["额定容量/数量"],
    assetCode: edit?.assetCode ?? "",
    bayCode: edit?.bayCode ?? "",
    quantity: edit?.quantity ?? copy?.quantity ?? null,
    runState: edit?.runState ?? "未登记",
    ...(edit?.runState === "停运" && edit.stoppedOn ? { stoppedOn: edit.stoppedOn } : {}),
  };
}

export function changeManualState(values: ManualValues, runState: ManualValues["runState"]): ManualValues {
  if (values.runState === runState) return values;
  const { stoppedOn: _, ...fields } = values;
  return { ...fields, runState };
}

export function validStoppedOn(value?: string) {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function matchesManual(row: ManualValues, values: ManualValues) {
  return (
    row.quantity === values.quantity &&
    row.runState === values.runState &&
    row.stoppedOn === values.stoppedOn &&
    manualTextFields.every(([key]) => row[key] === values[key])
  );
}

// 日常维护和线路草稿只接受在册档案，退役档案和历史头版须明确指定。
export function validManual(row: ManualRow | null, station: string, retired = false): row is ManualRow {
  return (
    !!row &&
    row.stationId === station &&
    row.source === "manual" &&
    /^M-[a-f0-9]{32}$/.test(row.id) &&
    Number.isSafeInteger(row.version) &&
    row.version > 0 &&
    row.role === "operator" &&
    typeof row.at === "string" &&
    Number.isFinite(Date.parse(row.at)) &&
    (retired
      ? row.version > 1 &&
        row.retirement?.beforeVersion === row.version - 1 &&
        typeof row.retirement.reason === "string" &&
        !!stripServiceText(row.retirement.reason) &&
        Array.from(row.retirement.reason).length <= 200
      : !("retirement" in row)) &&
    runStates.includes(row.runState) &&
    // 旧停运版可以缺日，新增或修订时由表单要求补齐。
    (row.stoppedOn === undefined || (row.runState === "停运" && validStoppedOn(row.stoppedOn))) &&
    (row.quantity === null || (Number.isSafeInteger(row.quantity) && row.quantity > 0)) &&
    manualTextFields.every(
      ([key, , limit, required]) =>
        typeof row[key] === "string" && Array.from(row[key]).length <= limit && (!required || !!row[key].trim()),
    )
  );
}

export function validManualList(rows: ManualRow[] | undefined, station: string, retired = false): rows is ManualRow[] {
  return (
    Array.isArray(rows) &&
    rows.every((row) => validManual(row, station, retired)) &&
    new Set(rows.map((row) => row.id)).size === rows.length
  );
}

export function sameManualVersion(row: ManualRow | null, expected: ManualRow) {
  return (
    validManual(row, expected.stationId, !!expected.retirement) &&
    row.id === expected.id &&
    row.version === expected.version &&
    row.at === expected.at &&
    row.retirement?.reason === expected.retirement?.reason &&
    matchesManual(row, expected)
  );
}

export function validManualHistory(entries: ManualRow[], row: ManualRow) {
  return (
    Array.isArray(entries) &&
    entries.length === row.version &&
    sameManualVersion(entries[0], row) &&
    entries
      .slice(1)
      .every(
        (item, i) => validManual(item, row.stationId) && item.id === row.id && item.version === row.version - 1 - i,
      ) &&
    (!row.retirement || matchesManual(entries[1], row))
  );
}

export function retirementReceived(before: ManualRow, reason: string, receipt: ManualRow | null): receipt is ManualRow {
  return (
    !before.retirement &&
    validManual(receipt, before.stationId, true) &&
    receipt.id === before.id &&
    receipt.version === before.version + 1 &&
    receipt.retirement?.reason === reason &&
    matchesManual(receipt, before)
  );
}
