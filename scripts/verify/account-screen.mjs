// 使用所验版本的大屏客户端，读取本次验证进程创建的本机虚构库。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const origin = 'http://127.0.0.1:3102';
const port = Number(process.argv[2]);
assert.ok(Number.isInteger(port) && port >= 1 && port <= 65535);
const base = `http://127.0.0.1:${port}/api`;
const send = globalThis.fetch;
let requests = 0;
globalThis.fetch = (url, init) => {
  assert.ok(typeof url === 'string' && url.startsWith(base + '/') && init.redirect === 'error');
  const headers = new Headers(init.headers);
  assert.ok(!headers.has('X-Demo-Role'));
  headers.set('Origin', origin);
  requests++;
  return send(url, { ...init, headers });
};

globalThis.__SCREEN_MODE__ = 'local';
globalThis.__SCREEN_API__ = base;
const load = file => import(pathToFileURL(resolve('src', file)));
const { access, stations, energy, deviceInfo, linkedScope } = await load('data.js');
const { monthAlignment, readOperations } = await load('operations.js');
const { regionData } = await load('region-data.js');
const users = JSON.parse(readFileSync(0, 'utf8'));
const signal = new AbortController().signal;
const month = '2026-11';
let ended = false;
const login = pair => access.login(...pair, () => { ended = true; });

assert.ok(access.local && !access.active());
await assert.rejects(login(users[0]));
assert.ok(!access.active());
for (const [identity, ids, total] of [[users[1], ['S2'], 4094460], [users[2], ['S1', 'S2'], 9553740]]) {
  await login(identity);
  try {
    const sites = await stations(signal);
    assert.deepEqual(sites.map(site => site.id), ids);
    const region = await regionData(sites, month, signal);
    assert.equal(region.actual, total);
    const scope = linkedScope('?station=S1&month=2026-11&device=S1-D1', sites);
    if (ids.length === 1) {
      assert.ok(!scope.site && !scope.device);
      const before = requests;
      await assert.rejects(energy('S1', month, signal), { status: 403 });
      assert.equal(requests, before);
    } else {
      assert.equal(scope.device, 'S1-D1');
    }
    for (const id of ids) {
      const detail = await deviceInfo(id, id + '-D5', signal);
      assert.equal(detail.stationId, id);
      const report = await energy(id, month, signal);
      const operations = await readOperations(id, month, signal);
      assert.deepEqual(operations.errors, {});
      assert.equal(monthAlignment(operations.annual, report), 'match');
      assert.equal(region.rows.find(row => row.id === id).actual, report.actual);
    }
  } finally {
    assert.ok(await access.logout());
  }
  assert.ok(!access.active() && !ended);
  const before = requests;
  await assert.rejects(stations(signal));
  assert.equal(requests, before);
}
console.log('screen-account:ok');
