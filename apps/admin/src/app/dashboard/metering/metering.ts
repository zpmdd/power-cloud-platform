export const types = {
  generation: "发电量",
  export: "上网电量",
  import: "下网电量",
  auxiliary: "综合厂用电量",
} as const;

export type Kind = keyof typeof types;
export const kinds = Object.keys(types) as Kind[];
export type Unit = "万 kWh" | "kWh";
type Kwh = number | null;

export type Metric = {
  planKwh: Kwh;
  actualKwh: Kwh;
  dayCount: number;
  deviationKwh: Kwh;
  completionRate: number | null;
};

export type Summary = {
  calendarDays: number;
  metrics: Record<Kind, Metric>;
  analysis: {
    limitedDays: number | null;
    flagDays?: number | null;
    curtailedKwh: Kwh;
    curtailedDays?: number | null;
    faultLossKwh: Kwh;
    faultLossDays?: number | null;
  };
};

export type PlanRow = Summary & { month: string; generationPlanVersion?: number; exportPlanVersion: number | null };
export type Annual = { year: string; months: PlanRow[]; total: Summary };
export type Monthly = PlanRow & { stationId: string; days: Reading[]; snapshot?: string };

export const labels = {
  kwh: "计划上网电量",
  exportKwh: "上网电量",
  importKwh: "下网电量",
  auxiliaryKwh: "综合厂用电量",
  curtailedKwh: "限电量",
  faultLossKwh: "故障损失电量",
  limited: "限电状态",
};
export type Field = Exclude<keyof typeof labels, "limited">;
export const dailyFields = ["exportKwh", "importKwh", "auxiliaryKwh", "curtailedKwh", "faultLossKwh"] as const;
export type DailyDetails = {
  weather?: string | null;
  irradiationMethod?: string | null;
  irradiationMJPerM2?: number | null;
  averageWindMs?: number | null;
  peakLoadMW?: number | null;
  dispatchLimitLossKwh?: Kwh;
  equipmentFaultLossKwh?: Kwh;
  externalLossKwh?: Kwh;
  onDuty?: string | null;
  brief?: string | null;
  note?: string | null;
};
export type Values = Partial<Record<Field, Kwh>> & { limited?: boolean | null; details?: DailyDetails | null };
export type Reading = Record<(typeof dailyFields)[number], Kwh> & {
  date: string;
  details?: DailyDetails | null;
  generationKwh: Kwh;
  generationVersion: number | null;
  version: number | null;
  limited: boolean | null;
};

// 无有效独立版的日期仅作补录候选。初填或重录由原日留痕决定。
export function availableDays({ startDate, endDate }: { startDate: string; endDate: string }, days: Reading[]) {
  const existing = new Set(days.filter((row) => row.version !== null).map((row) => row.date));
  const dates: string[] = [];
  const end = Date.parse(endDate);
  for (let day = Date.parse(startDate); day <= end; day += 86400000) {
    const date = new Date(day).toISOString().slice(0, 10);
    if (!existing.has(date)) dates.push(date);
  }
  return dates;
}

export type Target = {
  kind: "plans" | "daily";
  period: string;
  version: number | null;
  values: Values;
  history: boolean;
};

export function planTarget(row: PlanRow, history: boolean): Target {
  return {
    kind: "plans",
    period: row.month,
    version: row.exportPlanVersion,
    values: { kwh: row.metrics.export.planKwh },
    history,
  };
}

// 小数读数先还原为整数个 0.1 kWh，万 kWh 仅在十分位非零时追加第五位。
export function decimal(value: Kwh, unit: Unit) {
  if (value === null) return "";
  let magnitude = Math.abs(value);
  let digit = 0;
  if (!Number.isInteger(magnitude)) {
    const tenths = Math.round(magnitude * 10);
    magnitude = Math.floor(tenths / 10);
    digit = tenths % 10;
  }
  const sign = value < 0 && (magnitude || digit) ? "-" : "";
  if (unit === "kWh") return `${sign}${magnitude}${digit ? `.${digit}` : ""}`;
  const fraction = String(magnitude % 10000).padStart(4, "0");
  return `${sign}${Math.floor(magnitude / 10000)}.${fraction}${digit || ""}`;
}

export function amount(value: Kwh, unit: Unit) {
  return decimal(value, unit).replace(/\d+/, (digits) => Number(digits).toLocaleString("zh-CN")) || "—";
}

export function readingDigits(unit: Unit, field?: Field) {
  const grid = field === "exportKwh" || field === "importKwh";
  return (unit === "万 kWh" ? 4 : 0) + (grid ? 1 : 0);
}

export function parseReading(value: string, unit: Unit, field?: Field): Kwh | undefined {
  if (!value) return null;
  const match = /^(\d{1,10})(?:\.(\d{1,5}))?$/.exec(value);
  if (!match) return;
  const [, integer, fraction = ""] = match;
  const wan = unit === "万 kWh";
  if ((wan && integer.length > 6) || fraction.length > readingDigits(unit, field)) return;
  const tenths = Number(integer + fraction.padEnd(wan ? 5 : 1, "0"));
  return tenths <= 10_000_000_000 ? tenths / 10 : undefined;
}

export function rate(value: number | null) {
  return value === null ? "—" : `${value.toFixed(2)}%`;
}

export function flag(value: boolean | null) {
  if (value === null) return "未填";
  return value ? "限电" : "未限电";
}

export function metricCells(metric: Metric, unit: Unit) {
  return [
    decimal(metric.planKwh, unit),
    decimal(metric.actualKwh, unit),
    metric.dayCount,
    decimal(metric.deviationKwh, unit),
    metric.completionRate === null ? "" : rate(metric.completionRate),
  ];
}

export function monthlyCsvRows(data: Monthly, rows: Kind[], unit: Unit) {
  if (!rows.length) return [];
  const { analysis } = data;
  // 保留原列顺序。旧服务没有提供的已报天数留空，明确返回的 0 原样保留。
  const station = [
    analysis.limitedDays,
    decimal(analysis.curtailedKwh, unit),
    decimal(analysis.faultLossKwh, unit),
    analysis.flagDays ?? null,
    analysis.curtailedDays ?? null,
    analysis.faultLossDays ?? null,
  ];
  const result = rows.map((key) => [
    data.month,
    types[key],
    ...metricCells(data.metrics[key], unit),
    key === "export" ? data.exportPlanVersion : null,
    ...station.map(() => null),
  ]);
  // 全站指标单列一次，避免按电量口径导出后被重复相加。
  result.push([data.month, "全站限电与损失", null, null, null, null, null, null, ...station]);
  return result;
}

export function csvText(station: string, headers: string[], rows: (string | number | null)[][]) {
  const lines = [["电站（虚构样例）", ...headers], ...rows.map((row) => [station, ...row])];
  return (
    "\uFEFF" +
    lines.map((line) => line.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n") +
    "\r\n"
  );
}
