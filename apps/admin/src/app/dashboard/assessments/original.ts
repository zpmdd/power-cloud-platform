import type { Original } from "./assessments";

export const originalUnits = ["分", "电量(kWh)"];
export const decimalPattern = /^[+-]?(0|[1-9][0-9]{0,11})([.][0-9]{1,4})?$/;
export const originalNumbers = { value: "原单考核值", amountYuan: "原单金额（元）", totalYuan: "原单总额（元）" };

export function originalForService(data: Original, allowItemName: boolean): Original {
  const { itemName, ...withoutName } = data;
  return allowItemName && itemName ? data : withoutName;
}

export function validOriginalItemName(name?: string) {
  return (
    name === undefined ||
    (typeof name === "string" &&
      name.length > 0 &&
      name === name.trim() &&
      Array.from(name).length <= 80 &&
      !/[\p{C}\p{Z}]/u.test(name.replaceAll(" ", "")))
  );
}

export function validOriginal(data: Original) {
  const fields = [data.value, data.amountYuan, data.totalYuan];
  return (
    originalUnits.includes(data.unit) &&
    validOriginalItemName(data.itemName) &&
    fields.some(Boolean) &&
    fields.every((text) => text === undefined || (typeof text === "string" && decimalPattern.test(text))) &&
    (data.reference === undefined ||
      (data.reference.length > 0 && data.reference === data.reference.trim() && data.reference.length <= 40))
  );
}

// 只汇总同原单、同单位、同方向的完整分项。十进制原文仍逐行保留。
export function originalSum(values: (string | undefined)[]) {
  if (values.length <= 1) return values[0] ?? null;
  let sum = BigInt(0);
  let scale = 0;
  for (const text of values) {
    if (text === undefined) return null;
    const [whole, fraction = ""] = text.split(".");
    scale = Math.max(scale, fraction.length);
    sum += BigInt(whole + fraction.padEnd(4, "0"));
  }
  const digits = sum.toString().replace("-", "").padStart(5, "0");
  return (sum < BigInt(0) ? "-" : "") + digits.slice(0, -4) + (scale ? "." : "") + digits.slice(-4).slice(0, scale);
}
