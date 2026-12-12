import assert from 'node:assert/strict';
import test from 'node:test';
import { deviceMatches, devices, deviceSummary, deviceTypeCounts, reconcileDevices } from '../src/data.js';
import { matchDevices } from '../src/layout.js';
import { validateState } from '../src/session.js';

const list = [
  { id: 'S1-D1', name: '虚构设备甲', type: '逆变器', status: 'normal' },
  { id: 'S1-D5', name: '虚构设备乙', type: '箱变', status: 'normal' },
  { id: 'S1-D3', name: '虚构设备丙', type: '逆变器', status: 'warning' },
  { id: 'S1-D9', name: '虚构设备丁', type: '虚构新类型', status: 'normal' }
];

test('按本站类型原值计数，同类分散、跨状态和无模型设备都只计一次', () => {
  const counts = deviceTypeCounts(list);
  assert.deepEqual([...counts], [['逆变器', 2], ['箱变', 1], ['虚构新类型', 1]]);
  const ids = [];
  for (const [type, count] of counts) {
    const rows = list.filter(row => deviceMatches(row, 'all', type));
    assert.equal(rows.length, count);
    ids.push(...rows.map(row => row.id));
  }
  assert.deepEqual(ids.sort(), list.map(row => row.id).sort());
  assert.equal(matchDevices(list, 'S1').has('S1-D9'), false);
  assert.equal(deviceTypeCounts([]).size, 0);
  assert.equal(deviceTypeCounts([{ type: '逆变' }, { type: '逆变器' }]).size, 2);
});

test('类型筛选命中全编号并保留定位，取消或改选状态后按全站清单查询', () => {
  const visible = (status, type = null) => list.filter(row => deviceMatches(row, status, type));
  const rows = visible('all', '逆变器');
  const { current } = reconcileDevices([], rows, 'S1-D3');
  assert.equal(matchDevices(list, 'S1').get(current.id).code, 'D3');
  assert.equal(deviceMatches(current, 'all', '箱变'), false);
  assert.deepEqual(visible('warning'), [current]);
  assert.deepEqual(visible('normal'), [list[0], list[1], list[3]]);
  assert.deepEqual(visible('all'), list);
  assert.deepEqual(visible('all', '逆变'), []);
});

test('告警台数按本站清单的类型与状态取交集，忽略事件、缺陷和其他字段', () => {
  const items = [
    ...list.map(item => ({ ...item, alarmCount: 99, defects: 7, offline: true })),
    { ...list[2], id: 'S1-D4' },
    { ...list[2], id: 'S1-D6', type: '主变' }
  ];
  const { total, warnings, types } = deviceSummary(items);
  assert.equal(total, 6);
  assert.equal(warnings, 3);
  assert.equal(types.size, 4);
  assert.deepEqual(types.get('逆变器'), { total: 3, warnings: 2 });
  assert.deepEqual(types.get('箱变'), { total: 1, warnings: 0 });
  for (const [type, group] of types) {
    const rows = items.filter(d => deviceMatches(d, 'warning', type));
    assert.equal(rows.length, group.warnings);
    assert.ok(rows.every(d => d.type === type && d.status === 'warning'));
  }
  assert.deepEqual(items.filter(d => deviceMatches(d, 'warning', '逆变器')).map(d => d.id), ['S1-D3', 'S1-D4']);
  assert.equal(deviceSummary(items.map(d => ({ ...d, status: 'normal' }))).warnings, 0);
  assert.deepEqual(deviceSummary([]), { total: 0, warnings: 0, types: new Map() });
});

test('更新或换站后按新清单重计，旧服务可省略站点字段，错站、空类型或重复设备拒绝整批', async t => {
  const signal = new AbortController().signal;
  let result = list;
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  const original = await devices('S1', signal);
  result = [{ ...list[0], type: '虚构新类型' }];
  const revised = await devices('S1', signal);
  assert.ok(reconcileDevices(original, revised, 'S1-D3').selectionLost);
  assert.deepEqual([...deviceTypeCounts(revised)], [['虚构新类型', 1]]);
  result = [{ ...list[1], id: 'S2-D5', stationId: 'S2' }];
  const other = await devices('S2', signal);
  assert.deepEqual([...deviceTypeCounts(other)], [['箱变', 1]]);
  for (const bad of [other[0], { ...list[1], stationId: 'S2' }, { ...list[1], type: '  ' },
    { ...list[1], type: null }, { ...list[0], type: '箱变' }]) {
    result = [list[0], bad];
    await assert.rejects(devices('S1', signal), /设备列表无效/);
  }
});

test('类型筛选仅随同站月同设备重载恢复，兼容旧选择并拒绝异常筛选组合', () => {
  const state = { site: 'S1', month: '2026-11', device: 'S1-D3', view: 'all', filter: 'all' };
  const read = saved => validateState(saved, state.site, state.month, state.device);
  const typed = { ...state, typeFilter: '逆变器' };
  assert.deepEqual(read(state), state);
  assert.deepEqual(read(typed), typed);
  const alarms = { ...typed, filter: 'warning' };
  assert.deepEqual(read(alarms), alarms);
  for (const change of [{ site: 'S2' }, { month: '2026-10' }, { device: 'S1-D1' },
    { typeFilter: [] }, { typeFilter: ' ' }, { filter: 'normal' }]) {
    assert.equal(read({ ...typed, ...change }), null);
  }
});
