import { decimal, type PlanRow } from "../metering/metering";
import type { ComparisonStation, ProductionStats } from "./comparison";
import { csvCell } from "./owner-data";
import { aggregate, gridKwhSum, gridRate, reportedSum } from "./report";

export type StatisticsSite = ComparisonStation & { statistics: ProductionStats };
export type StatisticsView = "generation-month" | "generation-year" | "monthly-analysis";
type Cell = number | string | null;
type Line = {
  key: string;
  cells: Cell[];
  summary?: boolean;
  lag?: boolean;
  span?: number;
};

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const items = map.get(id) ?? [];
    items.push(row);
    map.set(id, items);
  }
  return map;
}

function sumKnown(values: (number | null)[]) {
  return values.includes(null) ? null : reportedSum(values);
}

function completeGridKwh(values: (number | null)[]) {
  return values.includes(null) ? null : gridKwhSum(values);
}

// 按列控制最少小数位，只调整尾零，保留实录精度。
function kwh(value: number | null, minDigits = 4) {
  if (value === null) return null;
  const [whole, fraction] = decimal(value, "万 kWh").split(".");
  return `${whole}.${fraction.replace(/0+$/, "").padEnd(minDigits, "0")}`;
}

function percent(n: number | null, d: number | null) {
  if (n === null || !d) return null;
  return gridRate(n, d).toFixed(2);
}

export function calendarProgress(month: string, today: Date) {
  const [yr, m] = month.split("-").map(Number);
  const start = Date.UTC(yr, 0, 1);
  const day = 86400000;
  const end = (Math.floor((today.valueOf() + 8 * 3600000) / day) + 1) * day;
  const through = Math.min(end, Date.UTC(yr, m, 1));
  return Math.max(0, through - start) / (Date.UTC(yr + 1, 0, 1) - start);
}

function yearToDate(sites: StatisticsSite[], month: string) {
  const rows = sites.flatMap(({ grid }) => grid.months);
  const actual = rows.filter((row) => row.month <= month).map((row) => row.metrics.export.actualKwh);
  const plan = rows.map((row) => row.metrics.export.planKwh);
  return { actual: completeGridKwh(actual), plan: rows.length === sites.length * 12 ? sumKnown(plan) : null };
}

function equivalentHours(kwh: number, capacities: (number | null)[]) {
  if (!capacities.every((mw) => mw !== null)) return null;

  // 按各站原始十进制位数对齐后相加，不从容量展示值或浮点合计反推分母。
  const parts = capacities.map((mw) => {
    const [mantissa, exponent] = mw.toExponential().split("e");
    const digits = mantissa.replace(".", "");
    return { value: BigInt(digits), places: digits.length - 1 - Number(exponent) };
  });
  const places = Math.max(0, ...parts.map((part) => part.places));
  const scale = (n: number) => BigInt(10) ** BigInt(n);
  const mw = parts.reduce((sum, part) => sum + part.value * scale(places - part.places), BigInt(0));
  if (mw === BigInt(0)) return null;

  // 百分之一小时对应每 MW 10 kWh，即 100 个 0.1 kWh。只在此处四舍五入。
  const numerator = BigInt(kwh * 10) * scale(places);
  const denominator = mw * BigInt(100);
  const digits = ((numerator + denominator / BigInt(2)) / denominator).toString().padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function totals(
  sites: StatisticsSite[],
  months: PlanRow[],
  annual: boolean,
  month: string,
  level: "detail" | "summary" = "summary",
) {
  const supplied = aggregate(months.map((row) => row.metrics.export));
  const approved = sumKnown(sites.map((site) => site.statistics.approvedMW));
  const capacities = sites.map((site) => site.statistics.connectedMW);
  const imported = gridKwhSum(months.map((row) => row.metrics.import.actualKwh));
  const ytd = annual ? null : yearToDate(sites, month);
  const included = new Set(months.map((row) => row.month));
  const days = reportedSum(sites.flatMap((site) => [...included].map((m) => site.statistics.zeroDays[m])));
  const hours =
    supplied.actualKwh !== null && months.every((row) => row.metrics.export.dayCount)
      ? equivalentHours(supplied.actualKwh, capacities)
      : null;
  const planDigits = annual ? 2 : 3;
  const actualDigits = annual && level === "detail" ? 3 : 4;
  const cells: Cell[] = [
    kwh(supplied.planKwh, planDigits),
    kwh(supplied.actualKwh, actualDigits),
    supplied.completionRate?.toFixed(2) ?? null,
    ytd ? percent(ytd.actual, ytd.plan) : kwh(imported, actualDigits),
    hours,
    days,
    sumKnown(capacities)?.toFixed(3) ?? null,
  ];
  return { cells, approved: approved?.toFixed(3) ?? null, ytd };
}

const identity = ["业主", "省份", "电站名称", "核定容量（MW）"];
const after = ["等效利用小时数（h）", "未发电天数（天）", "并网容量（MW）"];
const planned = ["计划上网电量（万kWh）", "上网电量（万kWh）"];

export function productionRows(
  sites: StatisticsSite[],
  month: string,
  annual: boolean,
  progress: number,
  lagOnly: boolean,
) {
  const lines: Line[] = [];
  const headers = annual
    ? [...identity, "月份", ...planned, "完成率（%）", "下网电量（万kWh）", ...after]
    : [...identity, ...planned, "月完成率（%）", "当年完成率（%）", ...after];
  const visible: StatisticsSite[] = [];
  const selected = (site: StatisticsSite) => site.grid.months.filter((row) => annual || row.month === month);
  for (const [owner, group] of groupBy(sites, (site) => site.owner)) {
    const shown: StatisticsSite[] = [];
    for (const site of group) {
      const { stationId, name, statistics } = site;
      const months = selected(site);
      if (!months.length) continue;
      const info = [owner, statistics.province, name, statistics.approvedMW?.toFixed(3) ?? null];
      if (annual) {
        for (const [index, row] of months.entries()) {
          const { cells } = totals([site], [row], true, month, "detail");
          lines.push({
            key: `${stationId}/${row.month}`,
            cells: [...info, row.month, ...cells],
            span: index === 0 ? months.length : 0,
          });
        }
        const subtotal = totals([site], months, true, month);
        lines.push({ key: `${stationId}/subtotal`, cells: [...info, "小计", ...subtotal.cells], summary: true });
      } else {
        const { cells, ytd } = totals([site], months, false, month, "detail");
        const lag = !!ytd?.plan && ytd.actual !== null && progress - ytd.actual / ytd.plan >= 0.1 - Number.EPSILON;
        if (lagOnly && !lag) continue;
        lines.push({ key: stationId, cells: [...info, ...cells], lag });
      }
      visible.push(site);
      shown.push(site);
    }
    if (!annual && shown.length) {
      const subtotal = totals(shown, shown.flatMap(selected), false, month);
      lines.push({
        key: `subtotal/${owner}`,
        cells: [owner, null, "小计", subtotal.approved, ...subtotal.cells],
        summary: true,
      });
    }
  }
  if (visible.length) {
    const grand = totals(visible, visible.flatMap(selected), annual, month);
    const label: Cell[] = ["合计", null, `${visible.length} 座电站`, grand.approved];
    if (annual) label.push(null);
    lines.push({ key: "total", cells: [...label, ...grand.cells], summary: true });
  }
  const months = visible.flatMap(selected);
  // 发电曲线与上网完成率共用筛后的电站范围，按各自的电量字段取数。
  const chart = annual
    ? Array.from(
        groupBy(months, (row) => row.month),
        ([period, rows]) => {
          const { actualKwh, planKwh } = aggregate(rows.map((row) => row.metrics.generation));
          return { label: `${Number(period.slice(5))} 月`, values: [actualKwh, planKwh] };
        },
      )
    : visible.map((site) => {
        const { actualKwh, planKwh } = selected(site)[0].metrics.generation;
        return { label: site.name, values: [actualKwh, planKwh] };
      });
  const count = (kind: "generation" | "export") => months.reduce((sum, row) => sum + row.metrics[kind].dayCount, 0);
  const expected = months.reduce((sum, row) => sum + row.calendarDays, 0);
  return {
    headers,
    lines,
    chart,
    coverage: `上网量已报 ${count("export")}/${expected} 站日，发电量已报 ${count("generation")}/${expected} 站日`,
  };
}

export function analysisRows(sites: StatisticsSite[], month: string) {
  const headers = [
    "项目部",
    ...planned,
    "限电量（万kWh）",
    "限电率（%）",
    "故障损失电量（万kWh）",
    "外部原因或检修损失电量（万kWh）",
    "发电量完成率（%）",
    "加上限电完成率（%）",
    "加上故障损失电量完成率（%）",
    "加上外部原因或检修损失电量完成率（%，试算）",
    "上网量已报站日",
    "外部或检修损失已报站日",
    "应报站日",
  ];
  const lines: Line[] = [];
  const chart = [];
  for (const [key, group] of groupBy(sites, (s) => s.statistics.projectId)) {
    const rows = group.flatMap((s) => s.grid.months.filter((r) => r.month === month));
    if (rows.length !== group.length) continue;
    const plan = sumKnown(rows.map((r) => r.metrics.export.planKwh));
    const actual = completeGridKwh(rows.map((r) => r.metrics.export.actualKwh));
    const limit = reportedSum(rows.map((r) => r.analysis.curtailedKwh));
    const fault = reportedSum(rows.map((r) => r.analysis.faultLossKwh));
    const external = group.map((s) => s.statistics.external[month]);
    const loss = reportedSum(external.map((e) => e.kwh));
    chart.push({ label: group[0].statistics.project, values: [limit, fault, loss] });
    const days = rows.reduce((n, r) => n + r.calendarDays, 0);
    const reported = rows.reduce((n, r) => n + r.metrics.export.dayCount, 0);
    function add(value: number | null, counts: (number | null | undefined)[]) {
      if (
        value === null ||
        actual === null ||
        reported !== days ||
        counts.reduce<number>((a, b) => a + (b ?? 0), 0) !== days
      )
        return null;
      return gridKwhSum([actual, value]);
    }
    const withLimit = add(
      limit,
      rows.map((r) => r.analysis.curtailedDays),
    );
    const withFault = add(
      fault,
      rows.map((r) => r.analysis.faultLossDays),
    );
    const withExternal = add(
      loss,
      external.map((e) => e.days),
    );
    lines.push({
      key,
      cells: [
        group[0].statistics.project,
        kwh(plan, 5),
        kwh(actual, 5),
        kwh(limit, 5),
        percent(limit, withLimit),
        kwh(fault, 5),
        kwh(loss, 5),
        percent(actual, plan),
        percent(withLimit, plan),
        percent(withFault, plan),
        percent(withExternal, plan),
        reported,
        external.reduce((n, item) => n + item.days, 0),
        days,
      ],
    });
  }
  return { headers, lines, chart, coverage: `${lines.length} 个项目部 · ${sites.length} 座电站` };
}

export function statisticsCsv(period: string, table: { headers: string[]; lines: Line[] }, note: string) {
  const headers = ["期间（虚构演示）", ...table.headers, "计算说明"];
  const values = table.lines.map((row) => [period, ...row.cells, note]);
  const csv = [headers, ...values].map((row) => row.map(csvCell).join(",")).join("\r\n");
  return `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csv}\r\n`)}`;
}
