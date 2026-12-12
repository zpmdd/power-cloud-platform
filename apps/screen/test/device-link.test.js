import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DeviceMismatch, deviceInfo, devices, linkedScope, reconcileDevices, scopeURL
} from '../src/data.js';
import { matchDevices } from '../src/layout.js';
import { loadOnReload, saveOnReload } from '../src/session.js';

const sites = [{ id: 'S1' }, { id: 'S2' }];
const month = '2026-11';
const link = '?station=S2&month=2026-11&device=S2-D5';
const device = { stationId: 'S2', id: 'S2-D5', name: '虚构箱变', type: '箱变', status: 'warning' };

test('运维中心的完整编号经本站清单确认后命中模型和同站详情，兼容转义分隔符', async t => {
  const paths = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    paths.push(path);
    assert.equal(init.method ?? 'GET', 'GET');
    return Response.json(paths.length === 1 ? [device] : { ...device, model: '虚构型号' });
  });
  const parsed = linkedScope(link, sites);
  assert.deepEqual(parsed, { site: sites[1], month, warning: '', device: device.id });
  assert.deepEqual(linkedScope(link.replaceAll('&', '&amp;').replace('-D5', '%2DD5'), sites), parsed);
  const signal = new AbortController().signal;
  const list = await devices(parsed.site.id, signal);
  const { current } = reconcileDevices([], list, parsed.device);
  assert.deepEqual(current, device);
  assert.equal(matchDevices(list, parsed.site.id).get(current.id).code, 'D5');
  const info = await deviceInfo(parsed.site.id, current.id, signal);
  assert.equal(info.model, '虚构型号');
  assert.deepEqual(paths, ['/api/stations/S2/devices', '/api/stations/S2/devices/S2-D5']);
});

test('无权、缺失或重复的电站参数不落到默认站，设备不得推断站点', () => {
  for (const query of [link, '?device=S1-D5', link + '&station=S1', '?station=NoSite&device=S1-D5']) {
    const scope = linkedScope(query, sites.slice(0, 1));
    assert.equal(scope.site, null);
    assert.equal(scope.device, undefined);
    assert.match(scope.deviceWarning, /选择电站/);
  }
  assert.equal(linkedScope('?station=S2', sites.slice(0, 1)).site.id, 'S1');
});

test('错站、空值、空格、重复设备或不合法月份均不选中，站点不变', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(device));
  for (const query of [
    link.replace('S2-D5', 'S1-D5'), link.replace('S2-D5', 'S20-D5'), link.replace('S2-D5', 'D5'),
    link.replace('S2-D5', ''), link + '%20', link + '&device=S2-D5', link + '&amp;device=S2-D1',
    link.replace(month, '2026-13'), link + '&month=2026-10'
  ]) {
    const scope = linkedScope(query, sites);
    assert.equal(scope.site.id, 'S2');
    assert.equal(scope.device, undefined);
    assert.match(scope.deviceWarning, /设备/);
  }
  await assert.rejects(deviceInfo('S1', device.id, new AbortController().signal), DeviceMismatch);
  assert.equal(fetch.mock.callCount(), 0);
});

test('只认完整编号，未命中、设备被移除或切站后不沿用同号选择', () => {
  for (const id of ['S2-D50', 'S2-D', 'S2-d5', 'S2-D05']) {
    const scope = linkedScope(link.replace('S2-D5', id), sites);
    const result = reconcileDevices([], [device], scope.device);
    assert.equal(result.current, undefined);
    assert.equal(result.selectionLost, true);
  }
  const other = { ...device, stationId: 'S1', id: 'S1-D5' };
  for (const list of [[], [other]]) {
    assert.equal(reconcileDevices([device], list, device.id).selectionLost, true);
  }
});

test('切月保留当前设备，关闭、切站和复制新链接时移除旧编号及无关参数', () => {
  const href = 'https://example.invalid/demo/screen/' + link + '&amp;device=S1-D1&v=1&taskId=fiction&role=example&view=custom#view';
  const updated = scopeURL(href, 'S2', '2026-12', device.id);
  assert.deepEqual(updated.searchParams.getAll('device'), [device.id]);
  assert.equal(updated.searchParams.has('amp;device'), false);
  assert.equal(updated.searchParams.get('month'), '2026-12');
  assert.equal(updated.href, 'https://example.invalid/demo/screen/?station=S2&month=2026-12&device=S2-D5');
  const changed = scopeURL(updated, 'S2', month, 'S2-D6');
  assert.equal(linkedScope(changed.search, sites).device, 'S2-D6');
  for (const url of [scopeURL(changed, 'S2', month), scopeURL(changed, 'S1', month, device.id)]) {
    assert.equal(url.searchParams.has('device'), false);
    assert.equal(linkedScope(url.search, sites).device, undefined);
  }
});

test('仅同设备实际重载可恢复一次镜头、标牌和区域视图，重新打开链接不继承旧状态', t => {
  const data = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      setItem: (k, value) => data.set(k, value), getItem: k => data.get(k), removeItem: k => data.delete(k)
    }
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  let type = 'reload';
  t.mock.method(performance, 'getEntriesByType', () => [{ type }]);
  const saved = {
    site: 'S2', month, device: device.id, view: 'grid', filter: 'warning', tagsHidden: true, regional: true,
    pose: { eye: [8, 18, 32], target: [0, 4, 0] }
  };
  saveOnReload(saved);
  assert.deepEqual(loadOnReload('S2', month, device.id), saved);
  assert.equal(loadOnReload('S2', month, device.id), null);
  for (const id of [null, 'S2-D3']) {
    saveOnReload(saved);
    assert.equal(loadOnReload('S2', month, id), null);
  }
  type = 'navigate';
  saveOnReload(saved);
  assert.equal(loadOnReload('S2', month, device.id), null);
});
