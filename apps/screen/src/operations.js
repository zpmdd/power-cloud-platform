import { read, isMonth, percentage } from './data.js';

function check(condition) {
  if (!condition) throw new Error('运营数据与查询范围或口径不符');
}
const count = value => Number.isSafeInteger(value) && value >= 0;

function annualValues(values) {
  const { planKwh, actualKwh, hasPlan, hasData, dayCount, completionRate } = values;
  check(typeof hasPlan === 'boolean' && typeof hasData === 'boolean');
  check(count(planKwh) && count(actualKwh) && count(dayCount) && hasData === (dayCount > 0));
  check(completionRate === null || (hasData && hasPlan && planKwh > 0 && Number.isFinite(completionRate)));
  return {
    plan: hasPlan ? planKwh : null,
    actual: hasData ? actualKwh : null,
    days: dayCount,
    // The reports service knows which months have comparable plans and actuals.
    rate: completionRate
  };
}

export function annualSummary(report, site, month) {
  check(report.stationId === site && report.year === month.slice(0, 4));
  const entry = report.months.find(row => row.month === month);
  check(entry?.cumulative);
  return { period: annualValues(entry.cumulative), year: annualValues(report.total) };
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
  return Object.fromEntries(entries.map(([key], index) => {
    const result = results[index];
    return [key, result.status === 'fulfilled' ? result.value : null];
  }));
}
