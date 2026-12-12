import assert from 'node:assert/strict';
import test from 'node:test';
import { readLayout, writeLayout } from '../src/panels.js';

const defaults = { monthly: true, devices: true };
const key = 'screen:layout:v1';

function install(t, get) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { get, configurable: true });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
}

function memory(t) {
  const values = new Map();
  const store = {
    getItem: name => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
    removeItem: name => values.delete(name)
  };
  install(t, () => store);
  return { values, store };
}

test('首次读取默认双栏，显式保存仅写两个布尔值，恢复默认仅移除本布局', t => {
  const { values } = memory(t);
  values.set('other', 'unchanged');
  assert.deepEqual(readLayout(), { raw: null, value: defaults });
  for (const monthly of [false, true]) {
    for (const devices of [false, true]) {
      const input = { monthly, devices, wide: true, station: 'S1', device: 'S1-D1', pose: {}, filter: 'warning' };
      assert.equal(writeLayout(readLayout().raw, input), '');
      assert.deepEqual(readLayout().value, { monthly, devices });
      assert.deepEqual(JSON.parse(values.get(key)), { monthly, devices });
    }
  }
  assert.equal(writeLayout(readLayout().raw, null), '');
  assert.deepEqual(readLayout().value, defaults);
  assert.deepEqual([...values], [['other', 'unchanged']]);
});

test('损坏或夹带额外字段的布局不生效，读取不自动写回，显式恢复后可用', t => {
  const { values } = memory(t);
  for (const raw of ['{', 'null', '[]', '{}', '{"monthly":false}', '{"devices":1,"monthly":false}',
    '{"devices":false,"monthly":false,"wide":true}']) {
    values.set(key, raw);
    const state = readLayout();
    assert.match(state.error, /损坏/);
    assert.deepEqual(state.value, defaults);
    assert.equal(values.get(key), raw);
    assert.equal(writeLayout(state.raw, null), '');
    assert.equal(values.has(key), false);
  }
});

test('存储拒绝、写入超额、删除失败、静默丢弃均不能报告成功', t => {
  const { store } = memory(t);
  store.setItem = () => { throw new DOMException('', 'QuotaExceededError'); };
  assert.match(writeLayout(null, defaults), /不足/);
  store.setItem = () => {};
  assert.match(writeLayout(null, defaults), /无法确认/);
  store.removeItem = () => { throw new Error(); };
  assert.match(writeLayout(null, null), /不可用/);
});

test('禁用存储时保留默认布局和明确提示', t => {
  install(t, () => { throw new DOMException('', 'SecurityError'); });
  assert.deepEqual(readLayout().value, defaults);
  assert.match(readLayout().error, /不可用/);
  assert.match(writeLayout(readLayout().raw, defaults), /不可用/);
});

test('编辑期间其他页面修改不能被当前保存或恢复默认覆盖', t => {
  memory(t);
  const before = readLayout();
  const changed = { monthly: false, devices: true };
  assert.equal(writeLayout(before.raw, changed), '');
  assert.match(writeLayout(before.raw, null), /其他页面/);
  assert.match(writeLayout(before.raw, defaults), /其他页面/);
  assert.deepEqual(readLayout().value, changed);
});
