// Read-only integration check against the running local demonstration.
import assert from 'node:assert/strict';
import { stations, energy, devices, deviceInfo } from '../src/data.js';
import { matchDevices } from '../src/layout.js';

const fetchFromNode = globalThis.fetch;
globalThis.fetch = (path, options) => {
  assert.equal(options.method ?? 'GET', 'GET');
  assert.equal(options.headers['X-Demo-Role'], 'manager');
  return fetchFromNode(new URL(path, 'http://127.0.0.1:5173'), options);
};

const signal = new AbortController().signal;
const sites = await stations(signal);
assert.deepEqual(sites.map(s => s.id).sort(), ['S1', 'S2']);
for (const { id } of sites) {
  const list = await devices(id, signal);
  const layout = matchDevices(list);
  assert.equal(layout.size, 8);
  for (const item of list) {
    assert.ok(layout.has(item.id));
    const info = await deviceInfo(id, item.id, signal);
    assert.ok(info.model);
    for (const key of ['type', 'status', 'name']) assert.equal(info[key], item[key]);
  }
  console.log(id, '虚构设备', list.length, '条，告警', list.filter(d => d.status === 'warning').map(d => d.id));
  for (const [month, days] of [['2026-10', 31], ['2026-11', 30], ['2026-12', 31], ['2027-01', 0]]) {
    const report = await energy(id, month, signal);
    assert.equal(report.days.length, days);
    assert.equal(report.cumulative.at(-1) ?? 0, report.actualKwh);
    if (!days) assert.equal(report.completion, null);
    console.log(id, month, '日报', days, '月实绩', report.actualKwh, '月计划', report.planKwh, 'kWh');
  }
}
