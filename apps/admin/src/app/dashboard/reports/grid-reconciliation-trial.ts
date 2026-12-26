import { isSnapshot } from "@/lib/api";

import type { Reconciliation, ReconciliationDay } from "./grid-reconciliation";
import { daysInMonth } from "./report";

type Quantity = "supplied" | "generation" | "curtailed" | "fault";
type Day = Pick<ReconciliationDay, Quantity | "date" | "limited" | "unverified">;
export type TrialSource = { days: readonly Day[]; issues: readonly string[] };

function monthly(days: readonly Day[], key: Quantity) {
  let sum = 0;
  let count = 0;
  for (const day of days) {
    const value = day[key];
    if (value === null) continue;
    sum += value;
    count++;
  }
  return { count, value: count === days.length ? sum : null };
}

// 先按整数分数求差，最后一次舍入。两个分母的乘积可超出安全整数。
function percent(numerator: bigint, denominator: bigint, places: 3 | 5 = 5) {
  const negative = numerator < 0;
  const magnitude = negative ? -numerator : numerator;
  const rounded = (magnitude * BigInt(100 * 10 ** places) + denominator / BigInt(2)) / denominator;
  const digits = rounded.toString().padStart(places + 1, "0");
  return `${negative && rounded > 0 ? "-" : ""}${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

export function planProgress(actual: number | null, plan: number | null, complete: boolean) {
  if (actual === null || plan === null || plan <= 0) return null;
  return {
    rate: percent(BigInt(actual), BigInt(plan), 3),
    delta: actual - plan,
    reached: complete ? actual >= plan : null,
  };
}

export function assumeCurtailment(trial: Trial, plan: number | null, text: string) {
  const actual = trial.supplied.value;
  const limit = trial.curtailed.value;
  if (actual === null || plan === null || plan <= 0 || limit === null || text === "") return null;
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value > limit)
    return { error: "请输入范围内的整数 kWh。" };
  const rate = (a: number, b: number) => (b > 0 ? percent(BigInt(a), BigInt(b)) : null);
  return {
    value,
    unchanged: rate(actual, plan),
    added: rate(actual + value, plan),
    deducted: rate(actual, plan - value),
  };
}

function ratio(actual: ReturnType<typeof monthly>, curtailed: number | null) {
  const denominator = actual.value === null || curtailed === null ? null : actual.value + curtailed;
  const rate =
    denominator !== null && denominator > 0 && curtailed !== null
      ? percent(BigInt(curtailed), BigInt(denominator))
      : null;
  return { ...actual, denominator, rate };
}

export function trialForMonth({ days, issues }: TrialSource, snapshot?: string) {
  if (snapshot === undefined) return { error: "当前为分次核对，无法保证各项数据来自同一时点，暂不试算。" };
  const firstDate = days[0]?.date;
  const month = typeof firstDate === "string" ? firstDate.slice(0, 7) : "";
  if (
    !isSnapshot(snapshot) ||
    issues.length ||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ||
    days.length !== daysInMonth(month) ||
    days.some(
      (day, i) =>
        day.date !== `${month}-${String(i + 1).padStart(2, "0")}` ||
        day.unverified !== false ||
        (day.limited !== null && typeof day.limited !== "boolean") ||
        [day.supplied, day.generation, day.curtailed, day.fault].some(
          (v) => v !== null && (!Number.isSafeInteger(v) || v < 0 || v > 1_000_000_000),
        ) ||
        (day.limited === false && day.curtailed !== null && day.curtailed > 0),
    )
  )
    return { error: "日期、版本、限电标记或读数存在异常，请核实日报并重新核对。" };

  const curtailed = monthly(days, "curtailed");
  const fault = monthly(days, "fault");
  const supplied = ratio(monthly(days, "supplied"), curtailed.value);
  const generation = ratio(monthly(days, "generation"), curtailed.value);
  let difference = null;
  if (supplied.denominator && generation.denominator && curtailed.value !== null) {
    const a = BigInt(supplied.denominator);
    const b = BigInt(generation.denominator);
    difference = percent(BigInt(curtailed.value) * (b - a), a * b);
  }
  const overlapDays: { date: string; curtailed: number; fault: number; upper: number }[] = [];
  let range = null;
  if (curtailed.value !== null && fault.value !== null) {
    // 只在两列逐日齐全时取同日较小值。工单及不同日期的损失不参与。
    let upper = 0;
    let sharedDays = 0;
    for (const day of days) {
      if (day.curtailed === null || day.fault === null) continue;
      const limit = Math.min(day.curtailed, day.fault);
      overlapDays.push({ date: day.date, curtailed: day.curtailed, fault: day.fault, upper: limit });
      upper += limit;
      if (limit > 0) sharedDays++;
    }
    const separate = curtailed.value + fault.value;
    range = { sharedDays, upper, separate, minimum: separate - upper };
  }
  return { month, count: days.length, supplied, generation, difference, curtailed, fault, range, overlapDays };
}

export type Trial = Extract<ReturnType<typeof trialForMonth>, { month: string }>;

export function assumeTransfer(data: Reconciliation, id: string, text: string) {
  const { nextMonthLoss: next, ticketLoss } = data;
  if (!text || !id || !next || ticketLoss === null || data.issues.length) return null;
  const ticket = data.days.flatMap((day) => day.tickets ?? []).find((item) => item.id === id);
  if (!ticket?.lostKwh || ticket.stationId !== next.stationId) return null;
  const shifted = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(shifted) || shifted > ticket.lostKwh)
    return { error: "请输入不超过该单损失量的整数 kWh。" };
  const following = next.reportedKwh === null ? null : next.reportedKwh + shifted;
  if (following !== null && !Number.isSafeInteger(following)) return { error: "超出可核对范围。" };
  return { retained: ticket.lostKwh - shifted, shifted, current: ticketLoss - shifted, following };
}

function overlapInput(text: string, upper: number) {
  const value = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(value) && value <= upper ? value : undefined;
}

export function assumeOverlap(range: NonNullable<Trial["range"]>, text: string) {
  if (text === "") return null;
  const overlap = overlapInput(text, range.upper);
  if (overlap === undefined) return { error: "重合量超出范围或格式不符，请输入范围内的整数 kWh。" };
  return { overlap, total: range.separate - overlap };
}

export function assumeDailyOverlap({ overlapDays, range }: Trial, entries: Record<string, string>) {
  if (!range) return null;
  let filled = 0;
  let sum = 0;
  const rows = overlapDays.map((day) => {
    const text = day.upper > 0 ? (entries[day.date] ?? "") : "";
    const value = overlapInput(text, day.upper);
    if (value !== undefined) {
      filled++;
      sum += value;
    }
    return { ...day, text, invalid: text !== "" && value === undefined };
  });
  const complete = filled > 0 && filled === range.sharedDays;
  return { rows, filled, sum: filled ? sum : null, total: complete ? range.separate - sum : null };
}
