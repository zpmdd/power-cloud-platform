// Read-only integration check against the running local demonstration.
import assert from 'node:assert/strict';
import {
  stations, energy, devices, deviceInfo, read, linkedScope, reconcileDevices, deviceTypeCounts, deviceMatches
} from '../src/data.js';
import { regionData } from '../src/region-data.js';
import { monthAlignment, readOperations } from '../src/operations.js';
import { matchDevices } from '../src/layout.js';
import { benefitSource, estimate } from '../src/benefits.js';

const port = Number(process.argv[2] ?? 5173);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const fetchFromNode = globalThis.fetch;
globalThis.fetch = (path, options) => {
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(options.headers['X-Demo-Role'], 'manager');
  return fetchFromNode(new URL(path, `http://127.0.0.1:${port}`), options);
};

const signal = new AbortController().signal;
const sites = await stations(signal);
assert.deepEqual(sites.map(s => s.id).sort(), ['S1', 'S2']);
const regional = await regionData(sites, '2026-11', signal);
assert.equal(regional.rows.length, sites.length);
assert.equal(regional.capacity, sites.reduce((sum, row) => sum + row.capacityMW, 0));
assert.ok(regional.rows.every(row => !row.failed));
for (const { id } of sites) {
  const get = path => read('/' + encodeURIComponent(id) + path, signal);
  const list = await devices(id, signal);
  const marker = regional.rows.find(row => row.id === id);
  assert.equal(marker.warnings, list.filter(d => d.status === 'warning').length);
  assert.equal(marker.normal + marker.warnings, list.length);
  const stats = await get('/assets/stats');
  assert.equal(stats.stationId, id);
  assert.equal(stats.capacityMW, marker.capacity);
  assert.equal(stats.total, marker.devices);
  assert.equal(stats.byStatus.normal, marker.normal);
  assert.equal(stats.byStatus.warning, marker.warnings);
  const counts = deviceTypeCounts(list);
  assert.deepEqual(Object.fromEntries(counts), stats.byType);
  const classified = [];
  for (const [type, count] of counts) {
    const items = list.filter(device => deviceMatches(device, 'all', type));
    assert.equal(items.length, count);
    classified.push(...items.map(item => item.id));
  }
  assert.equal(classified.length, stats.total);
  assert.deepEqual(classified.sort(), list.map(item => item.id).sort());
  console.log(id, '各类型台数', Object.fromEntries(counts), '合计', classified.length);
  const layout = matchDevices(list, id);
  assert.equal(layout.size, 8);
  for (const item of list) {
    const link = new URLSearchParams({ station: id, month: '2026-11', device: item.id });
    const scope = linkedScope(link.toString(), sites);
    const { current } = reconcileDevices([], list, scope.device);
    assert.equal(scope.site.id, id);
    assert.equal(current, item);
    assert.ok(layout.has(current.id));
    const info = await deviceInfo(scope.site.id, current.id, signal);
    assert.ok(info.model);
    for (const key of ['type', 'status', 'name']) assert.equal(info[key], item[key]);
  }
  console.log(id, '虚构设备', list.length, '条，告警', list.filter(d => d.status === 'warning').map(d => d.id));
  let actual = 0;
  let plan = 0;
  let yearActual;
  for (const [month, days] of [['2026-10', 31], ['2026-11', 30], ['2026-12', 31], ['2027-01', 0]]) {
    const report = await energy(id, month, signal);
    const monthly = await get('/reports?month=' + month);
    assert.equal(monthly.stationId, id);
    assert.equal(monthly.month, month);
    assert.equal(monthly.hasData ? monthly.actualKwh : null, report.actual);
    assert.equal(monthly.hasPlan ? monthly.planKwh : null, report.plan);
    assert.equal(monthly.completionRate, report.completion);
    if (month === '2026-11') {
      assert.equal(marker.actual, report.actual);
      assert.equal(marker.plan, report.plan);
      assert.equal(marker.completion, report.completion);
    }
    assert.equal(report.days.length, days);
    assert.equal(report.cumulative.at(-1) ?? 0, report.actualKwh);
    assert.equal(report.actual, days ? report.actualKwh : null);
    assert.equal(report.plan, report.hasPlan ? report.planKwh : null);
    if (!days || !report.plan) assert.equal(report.completion, null);
    const overview = await readOperations(id, month, signal);
    assert.ok(Object.values(overview).every(Boolean));
    const { annual, inspections, production, defects } = overview;
    assert.equal(monthAlignment(annual, report), 'match');
    const source = benefitSource(id, month, report, annual);
    const example = {
      version: '虚构算例', value: '0.125', unit: 'kg CO₂e/kWh', start: '2026-10', end: '2026-12', partial: true
    };
    const trialMonth = estimate(source.current, example);
    const trialYear = estimate(source.selectedYear, example);
    if (days) {
      const eighth = kwh => (kwh / 8).toLocaleString('zh-CN') + ' kg CO₂e';
      assert.equal(trialMonth.result, eighth(monthly.actualKwh));
      assert.equal(trialYear.result, eighth(annual.year.actual));
      assert.deepEqual(source.selectedYear.reported.map(row => row.month), ['2026-10', '2026-11', '2026-12']);
      assert.equal(source.selectedYear.days, 92);
      assert.ok(estimate(source.selectedYear, { ...example, partial: false }).issue);
      console.log(id, month, '虚构试算 · 当月及选年已报部分', trialMonth.result, trialYear.result);
      actual += report.actualKwh;
      plan += report.planKwh;
      yearActual ??= annual.year.actual;
      assert.equal(annual.period.actual, actual);
      assert.equal(annual.period.plan, plan);
      assert.equal(annual.year.actual, yearActual);
      if (month === '2026-12') assert.deepEqual(annual.period, annual.year);
    } else {
      assert.match(trialMonth.issue, /未报/);
      assert.match(trialYear.issue, /未报/);
      assert.equal(annual.period.actual, null);
      assert.equal(annual.year.rate, null);
    }
    const monthlyChecks = await get('/inspections/report?month=' + month);
    const monthlyPlans = await get('/production/tasks?month=' + month);
    assert.equal(inspections.period.total, monthlyChecks.summary.total);
    assert.equal(inspections.period.archived, monthlyChecks.summary.byStatus.archived);
    assert.equal(production.period.total, monthlyPlans.length);
    assert.equal(production.period.archived, monthlyPlans.filter(t => t.status === 'archived').length);
    if (!inspections.legacy) {
      assert.equal(inspections.period.executed, monthlyChecks.summary.executedCount);
      const number = Number(month.slice(5));
      const execution = await get('/inspections/execution?year=' + month.slice(0, 4) +
        '&startMonth=' + number + '&endMonth=' + number);
      for (const group of execution.groups) {
        const item = group.taskType === 'production' ? production : inspections;
        assert.equal(item.period.executed, group.summary.executedCount);
        assert.equal(item.period.executionRate, group.summary.executionRate);
        assert.equal(item.period.rate, group.summary.archiveRate);
      }
    }
    assert.equal(defects.total, (await get('/defects?month=' + month)).length);
    console.log(id, month, '日报', days, '实绩/计划', report.actual ?? '—', report.plan ?? '—', 'kWh',
      '截至当月/全年', annual.period.actual, annual.year.actual, '巡检', inspections.period.total,
      '生产', production.period.total, '当月缺陷', defects.total);
  }
}
console.log('区域汇总', regional.capacity, 'MW', regional.actual, '/', regional.plan, 'kWh', '告警', regional.warnings);
