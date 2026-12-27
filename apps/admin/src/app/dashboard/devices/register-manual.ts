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
  quantity: number | null;
};

export type ManualRow = ManualValues & {
  source: "manual";
  stationId: string;
  id: string;
  version: number;
  at: string;
  role: "operator";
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
  };
}

export function matchesManual(row: ManualValues, values: ManualValues) {
  return (
    row.quantity === values.quantity &&
    row.runState === values.runState &&
    manualTextFields.every(([key]) => row[key] === values[key])
  );
}

export function validManual(row: ManualRow | null, station: string): row is ManualRow {
  return (
    !!row &&
    row.stationId === station &&
    row.source === "manual" &&
    /^M-[a-f0-9]{32}$/.test(row.id) &&
    Number.isSafeInteger(row.version) &&
    row.version > 0 &&
    row.role === "operator" &&
    Number.isFinite(Date.parse(row.at)) &&
    runStates.includes(row.runState) &&
    (row.quantity === null || (Number.isSafeInteger(row.quantity) && row.quantity > 0)) &&
    manualTextFields.every(
      ([key, , limit, required]) =>
        typeof row[key] === "string" && Array.from(row[key]).length <= limit && (!required || !!row[key].trim()),
    )
  );
}
