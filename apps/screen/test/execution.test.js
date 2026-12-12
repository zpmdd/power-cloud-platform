import assert from 'node:assert/strict';
import test from 'node:test';
import { executionSummary, readOperations } from '../src/operations.js';

const site = 'S1';
const month = '2026-11';
function counts(assigned = 0, submitted = 0, returned = 0, archived = 0) {
  return {
    total: assigned + submitted + returned + archived,
    executedCount: submitted + returned + archived,
    byStatus: { assigned, submitted, returned, archived }
  };
}
function report() {
  const group = (taskType, dateField, summary, november, december) => ({
    taskType, dateField, summary,
    byMonth: Array.from({ length: 12 }, (_, index) => ({
      month: '2026-' + String(index + 1).padStart(2, '0'),
      ...(index === 10 ? november : index === 11 ? december : counts())
    }))
  });
  return {
    stationId: site, year: '2026', startMonth: 1, endMonth: 12, taskType: 'all',
    groups: [
      group('production', 'startDate', counts(0, 1, 1, 1), counts(0, 0, 0, 1), counts(0, 1, 1)),
      group('inspection', 'assignedAt', counts(1, 0, 1), counts(1, 0, 1), counts())
    ]
  };
}

test('执行数包含退回任务，归档与执行分别计算，全年按总任务数加权', () => {
  const data = report();
  data.groups.reverse();
  const { production, inspections } = executionSummary(data, site, month);
  assert.deepEqual(production.year, { total: 3, executed: 3, archived: 1, executionRate: 100, rate: 33.33 });
  assert.deepEqual(production.period, { total: 1, executed: 1, archived: 1, executionRate: 100, rate: 100 });
  assert.deepEqual(inspections.year, { total: 2, executed: 1, archived: 0, executionRate: 50, rate: 0 });
  assert.deepEqual(inspections.period, inspections.year);
  const december = executionSummary(data, site, '2026-12');
  assert.equal(december.production.period.executed, 2);
  assert.equal(december.production.period.archived, 0);
  assert.deepEqual(december.inspections.period, { total: 0, executed: 0, archived: 0, executionRate: null, rate: null });
});

test('执行率与归档率由实际计数独立计算，旧端的临界舍入值不覆盖结果', () => {
  const data = report();
  const row = { ...counts(31, 0, 0, 1), executionRate: 3.12, archiveRate: 3.12 };
  data.groups[1].summary = row;
  data.groups[1].byMonth[10] = { ...row, month };
  const { year, period } = executionSummary(data, site, month).inspections;
  for (const summary of [year, period]) {
    assert.equal(summary.executionRate, 3.13);
    assert.equal(summary.rate, 3.13);
  }
});

test('拒绝异站、跨年、日期口径错误、缺失或重复月份和总数不符', () => {
  for (const change of [
    r => { r.stationId = 'S2'; }, r => { r.year = '2027'; }, r => { r.startMonth = 10; },
    r => { r.groups.pop(); }, r => { r.groups[0].taskType = 'inspection'; },
    r => { r.groups[1].dateField = 'startDate'; }, r => { r.groups[0].byMonth.pop(); },
    r => { r.groups[1].byMonth[0].stationId = 'S2'; }, r => { r.groups[1].byMonth[1].month = month; },
    r => { r.groups[1].byMonth[0].month = '2025-01'; }, r => { r.groups[0].summary.executedCount = 1; },
    r => { r.groups[1].summary = counts(2, 1); }, r => { r.groups[0].byMonth[10].total = -1; }
  ]) {
    const invalid = report();
    change(invalid);
    assert.throws(() => executionSummary(invalid, site, month));
  }
});

test('单次请求获取两类任务，拒绝越权、版本冲突或服务失败后改读旧统计', async t => {
  let status = 200;
  const paths = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(init.headers['X-Demo-Role'], 'manager');
    if (!path.includes('/inspections/') && !path.includes('/production/')) return Response.json({});
    paths.push(path);
    return Response.json(report(), { status });
  });
  const load = () => readOperations(site, month, new AbortController().signal);
  const data = await load();
  assert.equal(data.production.year.executed, 3);
  assert.equal(data.inspections.year.executed, 1);
  assert.deepEqual(paths, ['/api/stations/S1/inspections/execution?year=2026&startMonth=1&endMonth=12&taskType=all']);
  for (const [code, message] of [[401, '无访问权限'], [403, '无访问权限'], [409, '版本冲突'], [500, '读取失败']]) {
    paths.length = 0;
    status = code;
    const failed = await load();
    assert.equal(paths.length, 1);
    for (const key of ['inspections', 'production']) {
      assert.equal(failed[key], null);
      assert.ok(failed.errors[key].includes(message));
    }
  }
});
