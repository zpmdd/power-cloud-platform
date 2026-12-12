import test from 'node:test';
import assert from 'node:assert/strict';
import { devices, linkedScope, stations } from '../src/data.js';
import { markerFor, readStation, regionData } from '../src/region-data.js';

const sites = [
  { id: 'S1', name: '虚构光伏一站', capacityMW: 48 },
  { id: 'S2', name: '虚构光伏二站', capacityMW: 36 }
];
const month = '2026-11';
const mockReport = (stationId, kwh, planKwh = 1200) => ({
  stationId, month, actualKwh: kwh ?? 0, planKwh,
  days: kwh == null ? [] : [{ date: month + '-01', kwh, version: 1 }]
});
const mockDevice = (id, status = 'normal') => ({ id, status, name: '虚构标记', type: '逆变器' });

function api(t, overrides = {}) {
  const paths = [];
  const responses = {
    '': sites,
    '/S1/energy?month=2026-11': mockReport('S1', 1051),
    '/S2/energy?month=2026-11': mockReport('S2', 738),
    '/S1/devices': [mockDevice('S1-D1'), mockDevice('S1-D3', 'warning')],
    '/S2/devices': [mockDevice('S2-D1')],
    ...overrides
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.method ?? 'GET', 'GET');
    assert.deepEqual(init.headers, { 'X-Demo-Role': 'manager' });
    const path = url.slice('/api/stations'.length);
    paths.push(path);
    const result = responses[path];
    assert.ok(result, path);
    return typeof result === 'number' ? new Response('', { status: result }) : Response.json(result);
  });
  return paths;
}

test('两站分别展示容量、计划、实绩和当前告警，复用当前站请求且合计可核对', async t => {
  const paths = api(t);
  const { signal } = new AbortController();
  const first = readStation('S1', month, signal);
  const data = await regionData(sites, month, signal, 'S1', first);
  assert.equal(paths.length, 4);
  assert.equal(new Set(paths).size, 4);
  assert.deepEqual(data.rows.map(row => [row.id, row.actual, row.plan, row.capacity, row.normal, row.warnings]),
    [['S1', 1051, 1200, 48, 1, 1], ['S2', 738, 1200, 36, 1, 0]]);
  assert.deepEqual([data.capacity, data.actual, data.plan, data.warnings], [84, 1789, 2400, 1]);
  assert.throws(() => markerFor(sites[1], month, { stationId: 'S1', month }), /站月/);
  assert.throws(() => markerFor(sites[0], '2026-12', { stationId: 'S1', month }), /站月/);
});

test('仅查询可见站，单站不发其他站的请求，空范围不产生虚假合计', async t => {
  const paths = api(t, { '': [sites[1]] });
  const { signal } = new AbortController();
  const result = await regionData(await stations(signal), month, signal);
  assert.equal(result.rows.length, 1);
  assert.equal(result.capacity, 36);
  assert.equal(result.actual, 738);
  assert.deepEqual(paths, ['', '/S2/energy?month=2026-11', '/S2/devices']);
  const empty = await regionData([], month, signal);
  assert.equal(empty.warnings, null);
  assert.equal(empty.capacity, null);
});

test('启用虚构测试站后按本站缺报、报零和补报更新区域，停用后原设备链接不再读取本站', async t => {
  const id = 'Tabcdef123456';
  const trial = { id, name: '测试站·示例（虚构）', trial: true, capacityMW: 1.375 };
  const address = `?station=${id}&month=${month}&device=${id}-D5`;
  const visible = [...sites];
  const report = { ...mockReport(id, null, 0), hasPlan: false };
  const paths = api(t, {
    '': visible,
    [`/${id}/energy?month=${month}`]: report,
    [`/${id}/devices`]: [{ ...mockDevice(`${id}-D5`, 'warning'), stationId: id, type: '箱变' }]
  });
  const { signal } = new AbortController();
  visible.push(trial);
  for (const [value, total] of [[null, null], [0, 1789], [1, 1790]]) {
    Object.assign(report, mockReport(id, value, 0));
    const current = await stations(signal);
    assert.equal(linkedScope(address, current).device, `${id}-D5`);
    const result = await regionData(current, month, signal);
    assert.deepEqual([result.capacity, result.warnings, result.actual, result.plan], [85.375, 2, total, null]);
    const row = result.rows.at(-1);
    assert.deepEqual([row.id, row.actual, row.availability], [id, value, value == null ? '暂无月报' : '暂无计划']);
  }
  visible.pop();
  paths.length = 0;
  const current = await stations(signal);
  assert.equal(linkedScope(address, current).site, null);
  assert.deepEqual(paths, ['']);
  const remaining = await regionData(current, month, signal);
  assert.deepEqual([remaining.capacity, remaining.warnings, remaining.actual, remaining.plan], [84, 1, 1789, 2400]);
  assert.ok(paths.every(path => !path.includes(id)));
});

test('重复站点不得重复计入区域总量，非法月份不发业务请求', async t => {
  const paths = api(t, { '': [sites[0], { ...sites[0], name: '虚构别名' }] });
  const { signal } = new AbortController();
  await assert.rejects(stations(signal), /站点清单无效/);
  await assert.rejects(regionData(sites, '2026-13', signal), /月份无效/);
  assert.deepEqual(paths, ['']);
});

test('兼容未返回装机容量的站点清单，不补造装机量或丢失已读取的月报', async t => {
  api(t, { '': [sites[0], { id: sites[1].id, name: sites[1].name }] });
  const { signal } = new AbortController();
  const { capacity, actual, rows } = await regionData(await stations(signal), month, signal);
  assert.equal(capacity, null);
  assert.equal(actual, 1789);
  assert.deepEqual(rows.map(row => row.capacity), [48, null]);
});

test('无日报、实绩为零与无设备分别展示，单站缺项时不将余站当作全区', async t => {
  api(t, {
    '/S1/energy?month=2026-11': mockReport('S1', 0),
    '/S2/energy?month=2026-11': mockReport('S2', null, 0),
    '/S1/devices': []
  });
  const { rows, actual, plan, warnings } = await regionData(sites, month, new AbortController().signal);
  assert.equal(rows[0].actual, 0);
  assert.equal(rows[0].availability, '暂无设备');
  assert.equal(rows[1].actual, null);
  assert.equal(rows[1].availability, '暂无月报');
  assert.deepEqual([actual, plan, warnings], [null, null, 0]);
});

test('同一个计划数值 0 在两站含义不同，缺项不得由其他站记录补齐', async t => {
  api(t, {
    '/S1/energy?month=2026-11': { ...mockReport('S1', 41, 0), hasPlan: false },
    '/S2/energy?month=2026-11': { ...mockReport('S2', null, 0), hasPlan: true }
  });
  const { rows, actual, plan } = await regionData(sites, month, new AbortController().signal);
  assert.deepEqual(rows.map(row => [row.plan, row.actual, row.completion, row.availability]), [
    [null, 41, null, '暂无计划'], [0, null, null, '暂无日报']
  ]);
  assert.deepEqual([actual, plan], [null, null]);
});

test('区域保留已建的零计划和已报零电量，完成率只在本站有正计划和日报时显示', async t => {
  api(t, {
    '/S1/energy?month=2026-11': { ...mockReport('S1', 0, 0), hasPlan: true },
    '/S2/energy?month=2026-11': { ...mockReport('S2', 0, 32), hasPlan: true }
  });
  const { rows, actual, plan } = await regionData(sites, month, new AbortController().signal);
  assert.deepEqual(rows.map(row => [row.plan, row.actual, row.completion]), [[0, 0, null], [32, 0, 0]]);
  assert.deepEqual([actual, plan], [0, 32]);
});

test('401 或 403 时不显示该站业务指标，不回退其他角色', async t => {
  const paths = api(t, { '/S1/devices': 403, '/S2/energy?month=2026-11': 401 });
  const { rows, actual, plan, warnings } = await regionData(sites, month, new AbortController().signal);
  assert.equal(paths.length, 4);
  for (const row of rows) {
    assert.equal(row.denied, true);
    assert.deepEqual([row.actual, row.plan, row.completion, row.capacity, row.warnings], [null, null, null, null, null]);
  }
  assert.deepEqual([actual, plan, warnings], [null, null, null]);
});

test('只读请求遇到 409 和局部读取失败时分别提示，已成功的指标仍可核对', async t => {
  api(t, { '/S1/devices': 409, '/S2/energy?month=2026-11': 503 });
  const { rows, capacity } = await regionData(sites, month, new AbortController().signal);
  assert.equal(rows[0].availability, '版本冲突，请刷新');
  assert.equal(rows[0].actual, 1051);
  assert.equal(rows[0].warnings, null);
  assert.equal(rows[1].availability, '月报读取失败');
  assert.equal(rows[1].warnings, 0);
  assert.equal(capacity, 84);
});

test('拒绝编号或 stationId 属于异站的设备，切换月份后拒绝过期区域请求', async t => {
  api(t, {
    '/S1/devices': [mockDevice('S2-D1')],
    '/S2/devices': [{ ...mockDevice('S2-D2'), stationId: 'S1' }]
  });
  const controller = new AbortController();
  for (const site of sites) await assert.rejects(devices(site.id, controller.signal), /设备列表无效/);
  const pending = regionData(sites, month, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});
