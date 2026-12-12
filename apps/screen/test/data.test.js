import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, isMonth, shiftMonth, devices, deviceInfo, energy, stations } from '../src/data.js';

const month = '2026-11';
const report = {
  month, planKwh: 500, actualKwh: 480,
  days: [
    { date: '2026-11-03', kwh: 120, version: 1 },
    { date: '2026-11-01', kwh: 350, version: 2 },
    { date: '2026-11-02', kwh: 10, version: 1 }
  ]
};

test('虚构日报依日期累计，正确计算完成率及日均值', () => {
  const result = summarize(report);
  assert.deepEqual(result.cumulative, [350, 360, 480]);
  assert.equal(result.days[0].version, 2);
  assert.equal(result.completion, 96);
  assert.equal(result.average, 160);
  assert.equal(report.days[0].date, '2026-11-03');
});

test('日报修订后重新汇总，不将超计划的数值截到 100%', () => {
  const revised = summarize({
    ...report, actualKwh: 530,
    days: report.days.map((day, i) => i === 1 ? { ...day, kwh: 400, version: 3 } : day)
  });
  assert.equal(revised.days[0].version, 3);
  assert.equal(revised.completion, 106);
  assert.deepEqual(revised.cumulative, [400, 410, 530]);
});

test('空月份和零发电量具有不同含义', () => {
  const empty = summarize({ ...report, planKwh: 0, actualKwh: 0, days: [] });
  assert.equal(empty.completion, null);
  assert.equal(empty.average, null);
  const zero = summarize({ ...report, actualKwh: 0, days: [{ ...report.days[0], kwh: 0 }] });
  assert.equal(zero.average, 0);
  assert.equal(zero.completion, 0);
});

test('拒绝跨月、重复、负数及日报合计不符的数据', () => {
  assert.throws(() => summarize({ ...report, month: '2026-10' }), /日报数据/);
  assert.throws(() => summarize({ ...report, planKwh: -1 }), /月计划数据/);
  assert.throws(() => summarize({ ...report, days: [{ ...report.days[0], date: '2026-11-31' }] }), /日报数据/);
  assert.throws(() => summarize({ ...report, days: [report.days[0], report.days[0]] }), /日报数据/);
  assert.throws(() => summarize({ ...report, days: [{ ...report.days[0], kwh: -1 }] }), /日报数据/);
  assert.throws(() => summarize({ ...report, actualKwh: 490 }), /月报/);
});

test('月份步进跨年，拒绝格式无效与超范围月份', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('9999-12', 1), '9999-12');
  assert.equal(shiftMonth('1000-01', -1), '1000-01');
  for (const value of ['2026-13', '2026-00', '2026-2', '']) assert(!isMonth(value));
});

test('获取数据仅使用 manager 读请求，跨站或跨月响应不能覆盖所选内容', async t => {
  const signal = new AbortController().signal;
  const results = [
    [{ id: 'S1', name: '虚构电站' }], [{ id: 'S1-D1', type: '逆变器', name: '虚构设备', status: 'normal' }],
    { ...report, stationId: 'S2' }, { ...report, stationId: 'S1', month: '2026-12' },
    { stationId: 'S2', id: 'S1-D1' }, { stationId: 'S1', id: 'S1-D2' }
  ];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('/api/stations'));
    assert.equal(options.headers['X-Demo-Role'], 'manager');
    assert.equal(options.method ?? 'GET', 'GET');
    return Response.json(results.shift());
  });
  assert.equal((await stations(signal))[0].id, 'S1');
  assert.equal((await devices('S1', signal))[0].id, 'S1-D1');
  for (let i = 0; i < 2; i++) await assert.rejects(energy('S1', month, signal), /月报与选择不符/);
  for (let i = 0; i < 2; i++) await assert.rejects(deviceInfo('S1', 'S1-D1', signal), /设备与选择不符/);
});

test('网络中断、非成功状态都向页面报告失败', async t => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(stations(signal), /503/);
  fetch.mock.mockImplementation(async () => { throw new TypeError('网络中断'); });
  await assert.rejects(devices('S1', signal), /网络中断/);
});

test('同站重复和未知状态的设备不得当作正常设备展示', async t => {
  const sample = { id: 'S1-D1', type: '逆变器', name: '虚构设备', status: 'normal' };
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([sample, sample]));
  await assert.rejects(devices('S1', signal), /设备列表无效/);
  fetch.mock.mockImplementation(async () => Response.json([{ ...sample, status: 'unknown' }]));
  await assert.rejects(devices('S1', signal), /设备列表无效/);
});

test('月发电完成率以整数计算，97.225% 四舍五入为 97.23%', () => {
  const monthly = (actualKwh, planKwh = 5616000) => summarize({
    month, planKwh, actualKwh, days: [{ date: month + '-01', kwh: actualKwh, version: 1 }]
  });
  assert.equal(monthly(5460155).completion, 97.22);
  assert.equal(monthly(5460156).completion, 97.23);
  assert.equal(monthly(5460157).completion, 97.23);
  assert.equal(monthly(1, 0).completion, null);
  assert.equal(summarize({ month, planKwh: 1, actualKwh: 0, days: [] }).completion, null);
});
