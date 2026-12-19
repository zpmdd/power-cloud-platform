// 由隔离联调脚本传入本次创建的虚构任务。这里只按管理者身份读回。
import assert from 'node:assert/strict';
import { read } from '../src/data.js';
import { readOperations } from '../src/operations.js';

const [port, fixture] = process.argv.slice(2);
assert.ok(Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) <= 65535);
const { month, order, task, device, caseId, status, prior } = JSON.parse(fixture);
const get = globalThis.fetch;
globalThis.fetch = (path, init) => {
  assert.ok(path.startsWith('/api/stations/'));
  assert.equal(init.method ?? 'GET', 'GET');
  assert.equal(init.headers['X-Demo-Role'], 'manager');
  return get(new URL(path, 'http://127.0.0.1:' + port), { ...init, redirect: 'error' });
};

const signal = new AbortController().signal;
const atStation = suffix => read('/S1/' + suffix, signal);
const [overview, report, byDevice, detail, inspection, evidence, other] = await Promise.all([
  readOperations('S1', month, signal),
  atStation('defects/stats/report?month=' + month),
  atStation('defects?deviceId=' + encodeURIComponent(device)),
  atStation('defects/' + order),
  atStation('aerial/tasks/' + task),
  atStation('imagery/' + caseId),
  read('/S2/defects?month=' + month, signal),
]);
assert.deepEqual(overview.errors, {});
assert.equal(overview.defects.total, prior.total + 1);
assert.equal(overview.defects.open, prior.open + Number(status !== 'archived'));
assert.equal(overview.defects.archived, prior.archived + Number(status === 'archived'));
assert.equal(report.stats.total, overview.defects.total);
assert.equal(report.stats.open, overview.defects.open);
for (const rows of [report.items, byDevice]) {
  const found = rows.filter(item => item.id === order);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].stationId, found[0].deviceId, found[0].status], ['S1', device, status]);
}
assert.deepEqual([detail.imageryId, evidence.id, evidence.taskId, evidence.defectId], [caseId, caseId, task, order]);
assert.deepEqual([inspection.id, inspection.status], [task, 'completed']);
assert.deepEqual(evidence.history.filter(step => step.visible).map(step => step.taskId), [task, task]);
assert.ok(other.every(item => item.stationId === 'S2' && item.id !== order));
console.log('虚构航巡 · 大屏、本站设备、航巡任务、复核及缺陷报表一致。工单状态', status);
