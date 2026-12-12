import test from 'node:test';
import assert from 'node:assert/strict';
import { readAddress, writeAddress } from '../src/navigation.js';

const sites = [{ id: 'S1' }, { id: 'S2' }];
const base = 'https://example.invalid/demo/screen/';
const month = '2026-11';
const device = { station: 'S2', month, device: 'S2-D5', regional: false };

function tab(search) {
  const location = new URL(search, base);
  const entries = [{ href: location.href, state: null }];
  let index = 0;
  const history = {
    get state() { return entries[index].state; },
    get length() { return entries.length; },
    replaceState(state, _, url) {
      location.href = url;
      entries[index] = { state, href: location.href };
    },
    pushState(state, title, url) {
      entries.splice(++index);
      this.replaceState(state, title, url);
    },
    go(delta) {
      index += delta;
      location.href = entries[index].href;
    }
  };
  return { location, history };
}

test('首次加载即剔除多余参数，保留子路径和待核实的设备，重复键不能被合并成合法设备', () => {
  const browser = tab('?taskId=fiction&station=S2&amp;month=2026-11&device=S2-D5&role=example&view=custom#extra');
  assert.equal(readAddress(browser, []).site, null);
  assert.equal(browser.location.href, base + '?station=S2&month=2026-11&device=S2-D5');
  assert.equal(readAddress(browser, sites).device, device.device);
  assert.equal(browser.history.length, 1);
  const duplicated = tab('?station=S2&device=S2-D5&amp;device=S2-D1&view=extra');
  assert.match(readAddress(duplicated, sites).deviceWarning, /编号无效/);
  assert.deepEqual(duplicated.location.searchParams.getAll('device'), ['S2-D5', 'S2-D1']);
});

test('切月、换设备、进区域、换站和关闭详情可逐步前进后退，轮询和重复选择不增加历史', () => {
  const browser = tab('?station=S2&month=2026-11');
  const changes = [
    { station: 'S2', month, regional: false },
    device,
    { ...device, month: '2026-12' },
    { ...device, month: '2026-12', device: 'S2-D1' },
    { ...device, month: '2026-12', device: 'S2-D1', regional: true },
    { station: 'S1', month: '2026-12', regional: false },
    { station: 'S1', month: '2026-12', device: 'S1-D3', regional: false },
    { station: 'S1', month: '2026-12', regional: false }
  ];
  for (const change of changes) {
    writeAddress(browser, change, true);
    writeAddress(browser, change);
    writeAddress(browser, change, true);
  }
  assert.equal(browser.history.length, changes.length);
  const check = expected => {
    const current = readAddress(browser, sites);
    assert.equal(current.site.id, expected.station);
    assert.equal(current.month, expected.month);
    assert.equal(current.device, expected.device);
    assert.equal(current.regional, expected.regional);
    assert.equal(browser.location.searchParams.has('view'), false);
    writeAddress(browser, expected);
  };
  for (const previous of changes.slice(0, -1).reverse()) {
    browser.history.go(-1);
    check(previous);
  }
  for (const next of changes.slice(1)) {
    browser.history.go(1);
    check(next);
  }
});

test('区域记录只留在当前历史，设备失效原位清除，历史回看仍需校验权限', () => {
  const browser = tab('?station=S2&month=2026-11&device=S2-D5');
  writeAddress(browser, { ...device, regional: true }, true);
  assert.equal(readAddress(browser, sites).regional, true);
  assert.equal(readAddress(tab(browser.location.href), sites).regional, false);
  writeAddress(browser, { ...device, regional: true, device: null });
  assert.equal(browser.history.length, 2);
  assert.equal(readAddress(browser, sites).device, undefined);
  browser.history.go(-1);
  const revoked = readAddress(browser, sites.slice(0, 1));
  assert.equal(revoked.site, null);
  assert.equal(revoked.device, undefined);
  assert.match(revoked.deviceWarning, /手动选择/);
  writeAddress(browser, { ...device, station: 'S1' }, true);
  assert.equal(browser.location.href, base + '?station=S1&month=2026-11');
});

test('站点尚未确定时换月不会猜站、丢失待验证设备或转发外部参数', () => {
  const browser = tab('?station=S2&device=S2-D5&role=example&taskId=fiction');
  writeAddress(browser, { month: '2026-12', regional: false }, true);
  assert.equal(browser.location.href, base + '?station=S2&device=S2-D5&month=2026-12');
  assert.equal(readAddress(browser, sites).device, device.device);
  assert.equal(readAddress(browser, []).site, null);
});

test('站点清单未返回前打开区域不能把无效月份的设备链接改成有效定位', () => {
  const browser = tab('?station=S2&month=2026-13&device=S2-D5&view=extra');
  writeAddress(browser, { month, regional: true }, true);
  const scope = readAddress(browser, sites);
  assert.equal(scope.regional, true);
  assert.equal(scope.device, undefined);
  assert.match(scope.deviceWarning, /月份无效/);
  assert.equal(browser.location.searchParams.has('view'), false);
});
