import { read, isMonth, percentage, generationAmounts } from './data.js';

class InvalidReport extends Error {}

function check(condition) {
  if (!condition) throw new InvalidReport('运营数据与查询范围或口径不符');
}
const count = value => Number.isSafeInteger(value) && value >= 0;

function annualValues(values) {
  const { dayCount, hasData = dayCount > 0, actualKwh, completionRate } = values;
  check(count(actualKwh) && count(dayCount) && hasData === (dayCount > 0));
  const { plan, actual } = generationAmounts({ ...values, hasData });
  check(completionRate == null || Number.isFinite(completionRate));
  const rate = actual != null && plan > 0 ? completionRate ?? null : null;
  return { plan, actual, days: dayCount, rate };
}

function comparableMonths(total, rows) {
  // Keep the independent totals. Only paired, positive targets and their own
  // actuals contribute to the rate, including months reporting exactly zero.
  const sum = (items, key) => items.reduce((n, item) => n + (item[key] ?? 0), 0);
  check(sum(rows, 'plan') === (total.plan ?? 0) && sum(rows, 'actual') === (total.actual ?? 0)
    && sum(rows, 'days') === total.days);
  const paired = rows.filter(row => row.plan > 0 && row.actual != null);
  const rate = percentage(sum(paired, 'actual'), sum(paired, 'plan'));
  return { ...total, comparable: paired.length, rate };
}

export function annualSummary(report, site, month) {
  const { months, year } = report;
  check(report.stationId === site && year === month.slice(0, 4) && Array.isArray(months));
  check(months.every(row => isMonth(row.month) && row.month.startsWith(year) &&
    (row.stationId == null || row.stationId === site)));
  check(new Set(months.map(row => row.month)).size === months.length);
  const entry = months.find(row => row.month === month);
  check(entry?.cumulative);
  const period = annualValues(entry.cumulative);
  const fullYear = annualValues(report.total);
  const scope = { stationId: site, current: entry };
  // Legacy summaries can omit monthly details. Do not infer a month count.
  if (months.some(row => row.dayCount == null || row.actualKwh == null || row.planKwh == null)) {
    return { ...scope, period, year: fullYear };
  }
  const rows = months.map(row => ({ month: row.month, ...annualValues(row) }));
  return {
    ...scope,
    period: comparableMonths(period, rows.filter(row => row.month <= month)),
    year: comparableMonths(fullYear, rows)
  };
}

// Compare the selected month's row, never its year-to-date cumulative amount.
export function monthAlignment(annual, monthly) {
  if (!annual || !monthly) return 'unavailable';
  const row = annual.current;
  if (annual.stationId !== monthly.stationId || row.month !== monthly.month) return 'mismatch';
  const fields = ['planKwh', 'actualKwh', 'hasPlan', 'hasData', 'dayCount'];
  const values = { ...monthly, dayCount: monthly.days.length };
  let incomplete = false;
  for (const key of fields) {
    if (row[key] == null || (key === 'hasPlan' && !monthly.planKnown)) incomplete = true;
    else if (row[key] !== values[key]) return 'mismatch';
  }
  return incomplete ? 'legacy' : 'match';
}

function totals(total, archived) {
  check(count(total) && count(archived) && archived <= total);
  return { total, archived, rate: percentage(archived, total) };
}

export function inspectionSummary(report, site, month) {
  check(report.stationId === site && Array.isArray(report.byMonth));
  const year = month.slice(0, 4);
  let period = totals(0, 0);
  let total = 0;
  let archived = 0;
  const seen = new Set();
  for (const row of report.byMonth) {
    check(isMonth(row.month) && row.month.startsWith(year) && !seen.has(row.month));
    seen.add(row.month);
    const item = totals(row.total, row.byStatus.archived);
    if (row.month === month) period = item;
    total += item.total;
    archived += item.archived;
  }
  check(total === report.summary.total && archived === report.summary.byStatus.archived);
  return { period, year: totals(total, archived) };
}

export function productionSummary(tasks, site, month) {
  check(Array.isArray(tasks));
  let monthlyCount = 0;
  let monthlyArchived = 0;
  let archived = 0;
  for (const task of tasks) {
    check(task.stationId === site && task.startDate.startsWith(month.slice(0, 4) + '-'));
    check(['assigned', 'submitted', 'returned', 'archived'].includes(task.status));
    const done = task.status === 'archived';
    if (done) archived++;
    if (task.startDate.startsWith(month + '-')) {
      monthlyCount++;
      if (done) monthlyArchived++;
    }
  }
  return { period: totals(monthlyCount, monthlyArchived), year: totals(tasks.length, archived) };
}

export function defectSummary(stats, site) {
  const { stationId, total, open, byStatus } = stats;
  check(stationId === site && count(total) && count(open));
  check([byStatus.reported, byStatus.submitted, byStatus.returned, byStatus.archived].every(count));
  check(open === byStatus.reported + byStatus.submitted + byStatus.returned && total === open + byStatus.archived);
  return { total, open, ...byStatus };
}

export async function readOperations(site, month, signal) {
  check(isMonth(month));
  const base = '/' + encodeURIComponent(site);
  const year = month.slice(0, 4);
  /** @type {Array<[string, string, (data: object, site: string, month: string) => object]>} */
  const entries = [
    ['annual', '/reports/annual?year=' + year, annualSummary],
    ['inspections', '/inspections/report?year=' + year, inspectionSummary],
    ['production', '/production/tasks?year=' + year, productionSummary],
    ['defects', '/defects/stats?month=' + month, defectSummary]
  ];
  // A failed section is unavailable, never a zero count and never another site's data.
  const results = await Promise.allSettled(entries.map(async ([, path, summarize]) =>
    summarize(await read(base + path, signal), site, month)
  ));
  signal.throwIfAborted();
  const errors = {};
  const data = Object.fromEntries(entries.map(([key], index) => {
    const result = results[index];
    if (result.status === 'fulfilled') return [key, result.value];
    const status = result.reason?.status;
    if (status === 401 || status === 403) errors[key] = '无访问权限';
    else if (status === 409) errors[key] = '版本冲突，请联合刷新';
    else if (result.reason instanceof InvalidReport) errors[key] = '数据不一致，请联合刷新';
    else errors[key] = '读取失败';
    return [key, null];
  }));
  return { ...data, errors };
}
