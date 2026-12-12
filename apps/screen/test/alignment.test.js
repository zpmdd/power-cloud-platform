import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../src/data.js';
import { annualSummary, monthAlignment, readOperations } from '../src/operations.js';

const stationId = 'S1';
const month = '2026-11';
const values = { dayCount: 1, planKwh: 100, actualKwh: 45, hasPlan: true, hasData: true };
function yearly(current = values) {
  const previous = { ...values, planKwh: 50, actualKwh: 38 };
  const total = {
    ...values, planKwh: 50 + current.planKwh, actualKwh: 38 + current.actualKwh, dayCount: 1 + current.dayCount
  };
  return {
    stationId, year: '2026', total, months: [
      { month: '2026-10', ...previous, cumulative: previous }, { month, ...current, cumulative: total }
    ]
  };
}
function monthly(row = values) {
  const days = row.hasData ? [{ date: month + '-09', kwh: row.actualKwh, version: 1 }] : [];
  return summarize({ stationId, month, ...row, days });
}

test('逐项核对同站同月，年度累计不参与当月比对', () => {
  const summary = annualSummary(yearly(), stationId, month);
  const reading = monthly();
  assert.equal(summary.period.actual, 83);
  assert.equal(monthAlignment(summary, reading), 'match');
  for (const changed of [
    { stationId: 'S2' }, { month: '2026-10' }, { planKwh: 110 }, { actualKwh: 46 },
    { days: [...reading.days, { date: month + '-10', kwh: 0, version: 1 }] }
  ]) assert.equal(monthAlignment(summary, { ...reading, ...changed }), 'mismatch');
  assert.equal(monthAlignment(summary, null), 'unavailable');
  assert.equal(monthAlignment(null, reading), 'unavailable');
});

test('零计划、零实绩及空月可核对，标志不同不视作相同零值', () => {
  for (const hasPlan of [true, false]) {
    for (const hasData of [true, false]) {
      const zero = { hasPlan, hasData, dayCount: Number(hasData), planKwh: 0, actualKwh: 0 };
      const reading = monthly(zero);
      const summary = annualSummary(yearly(zero), stationId, month);
      assert.equal(monthAlignment(summary, reading), 'match');
      assert.equal(monthAlignment(summary, { ...reading, hasPlan: !hasPlan }), 'mismatch');
      assert.equal(monthAlignment(summary, { ...reading, hasData: !hasData }), 'mismatch');
      assert.equal(monthAlignment(summary, monthly({ ...zero, hasPlan: undefined })), 'legacy');
    }
  }
});

test('旧年报缺少明细只标注核对边界，保留已有累计，不将已知差异标为正常', () => {
  for (const field of Object.keys(values)) {
    const report = yearly();
    delete report.months[1][field];
    const summary = annualSummary(report, stationId, month);
    assert.equal(summary.year.actual, 83);
    assert.equal(monthAlignment(summary, monthly()), 'legacy', field);
  }
  const report = yearly();
  delete report.months[1].hasPlan;
  assert.equal(monthAlignment(annualSummary(report, stationId, month), monthly({ ...values, actualKwh: 0 })), 'mismatch');
});

test('修订恰好落在两次读取之间，拒绝旧累计，显式重读可核对且无自动循环', async t => {
  let requests = 0;
  const revised = { ...values, actualKwh: 47, planKwh: 115 };
  t.mock.method(globalThis, 'fetch', async path => {
    if (path.includes('reports/annual')) return Response.json(yearly(++requests === 1 ? values : revised));
    return new Response('', { status: 403 });
  });
  const read = () => readOperations(stationId, month, new AbortController().signal);
  const first = await read();
  assert.equal(monthAlignment(first.annual, monthly(revised)), 'mismatch');
  assert.equal(first.errors.defects, '无访问权限');
  assert.equal(requests, 1);
  assert.equal(monthAlignment((await read()).annual, monthly(revised)), 'match');
  assert.equal(requests, 2);
});
