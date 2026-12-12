// Read-only integration check against the running local demonstration.
import assert from 'node:assert/strict';
import { stations, energy, devices, deviceInfo } from '../src/data.js';
import { regionData } from '../src/region-data.js';
import { readOperations } from '../src/operations.js';
import { matchDevices } from '../src/layout.js';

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
  const list = await devices(id, signal);
  const marker = regional.rows.find(row => row.id === id);
  assert.equal(marker.warnings, list.filter(d => d.status === 'warning').length);
  assert.equal(marker.normal + marker.warnings, list.length);
  const layout = matchDevices(list, id);
  assert.equal(layout.size, 8);
  for (const item of list) {
    assert.ok(layout.has(item.id));
    const info = await deviceInfo(id, item.id, signal);
    assert.ok(info.model);
    for (const key of ['type', 'status', 'name']) assert.equal(info[key], item[key]);
  }
  console.log(id, '虚构设备', list.length, '条，告警', list.filter(d => d.status === 'warning').map(d => d.id));
  let actual = 0;
  let plan = 0;
  let yearActual;
  for (const [month, days] of [['2026-10', 31], ['2026-11', 30], ['2026-12', 31], ['2027-01', 0]]) {
    const report = await energy(id, month, signal);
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
    if (days) {
      actual += report.actualKwh;
      plan += report.planKwh;
      yearActual ??= annual.year.actual;
      assert.equal(annual.period.actual, actual);
      assert.equal(annual.period.plan, plan);
      assert.equal(annual.year.actual, yearActual);
      if (month === '2026-12') assert.deepEqual(annual.period, annual.year);
    } else {
      assert.equal(annual.period.actual, null);
      assert.equal(annual.year.rate, null);
    }
    const base = '/api/stations/' + id;
    const get = async path => (await globalThis.fetch(base + path, {
      headers: { 'X-Demo-Role': 'manager' }, signal
    })).json();
    const monthlyChecks = await get('/inspections/report?month=' + month);
    const monthlyPlans = await get('/production/tasks?month=' + month);
    assert.equal(inspections.period.total, monthlyChecks.summary.total);
    assert.equal(inspections.period.archived, monthlyChecks.summary.byStatus.archived);
    assert.equal(production.period.total, monthlyPlans.length);
    assert.equal(production.period.archived, monthlyPlans.filter(t => t.status === 'archived').length);
    assert.equal(defects.total, (await get('/defects?month=' + month)).length);
    console.log(id, month, '日报', days, '实绩/计划', report.actual ?? '—', report.plan ?? '—', 'kWh',
      '截至当月/全年', annual.period.actual, annual.year.actual, '巡检', inspections.period.total,
      '生产', production.period.total, '当月缺陷', defects.total);
  }
}
console.log('区域汇总', regional.capacity, 'MW', regional.actual, '/', regional.plan, 'kWh', '告警', regional.warnings);
