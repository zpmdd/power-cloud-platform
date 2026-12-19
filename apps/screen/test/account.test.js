import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { accountBase, createAccess } from '../src/account.js';

const base = 'http://127.0.0.1:32123/api';
const id = () => randomBytes(16).toString('hex');
const signal = new AbortController().signal;
const stations = [{ id: 'S1' }, { id: 'S2' }];

function fixture(t) {
  const access = createAccess('local', base);
  const messages = [];
  const calls = [];
  const response = {
    actorId: id(), username: id(), role: 'manager', stations: ['S1', 'S2'],
    expiresAt: new Date(Date.now() + 60000).toISOString(), token: randomBytes(32).toString('base64url')
  };
  let send = () => Response.json(stations);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    assert.ok(url.startsWith(base + '/'));
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers['X-Demo-Role'], undefined);
    if (url === base + '/login') {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Authorization, undefined);
      return Response.json(response);
    }
    if (url === base + '/logout') {
      assert.equal(options.method, 'POST');
      assert.equal(options.body, '{}');
      return Response.json({ ok: true });
    }
    assert.equal(options.method ?? 'GET', 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.headers.Authorization, `Bearer ${response.token}`);
    return send();
  });
  t.after(() => access.logout());
  return {
    access, calls, messages, response,
    login: () => access.login(response.username, id(), message => messages.push(message)),
    send: fn => { send = fn; }
  };
}

test('只接受精确回环地址与有效端口，缺配置、非法模式和未登录均不发请求', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('不应访问服务'));
  for (const port of [1, 80, 65535]) {
    const raw = `http://127.0.0.1:${port}/api`;
    assert.equal(accountBase(raw), raw);
  }
  for (const raw of [
    undefined, '', '/api', base + '/', base + '?x', base + '#', ' ' + base, base + '\n',
    ...['0', '01', '65536', '-1', '123:456'].map(port => `http://127.0.0.1:${port}/api`),
    'http://127.0.0.1/api', 'https://127.0.0.1:80/api', 'http://127.0.0.1:80@localhost/api',
    'http://localhost:80/api', 'http://127.1:80/api', 'http://example.invalid:80/api'
  ]) {
    assert.equal(accountBase(raw), null);
    const access = createAccess('local', raw);
    await assert.rejects(access.login(id(), id()), /配置/);
    await assert.rejects(access.read('', signal), /配置/);
  }
  assert.ok(createAccess('unknown', base).problem);
  for (const origin of ['http://127.0.0.1:5173', 'http://localhost:3102', 'https://example.invalid']) {
    await assert.rejects(createAccess('local', base, origin).login(id(), id()), /配置/);
  }
  for (const mode of ['demo', undefined]) {
    await assert.rejects(createAccess(mode, base, 'http://127.0.0.1:3102').read('', signal), /配置/);
  }
  await assert.rejects(createAccess('local', base).read('', signal), /登录/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('演示默认仍走同源读取，忽略外部账号地址', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/stations');
    assert.deepEqual(options.headers, { 'X-Demo-Role': 'manager' });
    return Response.json(stations);
  });
  for (const mode of [undefined, 'demo']) {
    const access = createAccess(mode, base, 'http://127.0.0.1:5173');
    assert.equal(access.local, false);
    assert.deepEqual(await access.read('', signal), stations);
  }
  assert.equal(mock.mock.callCount(), 2);
});

test('管理者先读清单，仅可读登录授权与当前清单交集，令牌只发给账号服务', async t => {
  const { access, calls, login, send, response } = fixture(t);
  await login();
  assert.deepEqual(Object.keys(JSON.parse(calls[0].options.body)).sort(), ['password', 'username']);
  assert.ok(!JSON.stringify(access).includes(response.token));
  await assert.rejects(access.read('/S1/devices', signal), /权限/);
  send(() => Response.json([stations[1]]));
  await access.read('', signal);
  for (const path of ['/S1/devices', '/S2/../S1/devices', '/S2/%2e%2e/S1', '//other', '/S2']) {
    await assert.rejects(access.read(path, signal), /权限/);
  }
  send(() => Response.json([]));
  await access.read('/S2/energy?month=2026-11', signal);
  assert.equal(await access.logout(), true);
  assert.equal(access.active(), false);
  await assert.rejects(access.read('', signal), /登录/);
  assert.deepEqual(calls.map(c => c.url.slice(base.length)),
    ['/login', '/stations', '/stations/S2/energy?month=2026-11', '/logout']);
  assert.equal(calls.at(-1).options.headers.Authorization, `Bearer ${response.token}`);
});

test('非管理者、空范围、过期或损坏的登录回执拒绝使用并回收可识别的会话', async t => {
  const { access, calls, login, response } = fixture(t);
  const good = { ...response };
  for (const delta of [{ role: 'operator' }, { role: 'reviewer' }, { stations: [] }, { stations: ['S2', 'S2'] },
    { stations: ['S3'] }, { actorId: null }, { expiresAt: new Date(0).toISOString() }, { expiresAt: null }]) {
    Object.assign(response, good, delta);
    await assert.rejects(login(), /管理者|无效/);
    assert.equal(access.active(), false);
    assert.equal(calls.at(-1).url, base + '/logout');
  }
  Object.assign(response, good, { token: ' ' });
  await assert.rejects(login(), /无效/);
  assert.equal(calls.at(-1).url, base + '/login');
});

test('撤权或清单越界时立即结束登录，站点读取不可用时允许重试', async t => {
  const { access, login, response, send, messages } = fixture(t);
  await login();
  send(() => { throw new Error(id()); });
  await assert.rejects(access.read('', signal), /无法连接/);
  assert.equal(access.active(), true);
  send(() => Response.json(stations));
  await access.read('', signal);
  send(() => Response.json([stations[0]]));
  await assert.rejects(access.read('', signal), /权限/);
  assert.equal(access.active(), false);
  response.stations = ['S2'];
  await login();
  await assert.rejects(access.read('', signal), /权限/);
  assert.equal(messages.length, 2);
  assert.equal(access.active(), false);
});

test('任意读取的 401、403 结束会话，409 保留登录但不交付业务值', async t => {
  const { access, login, send, messages } = fixture(t);
  for (const status of [409, 401, 403]) {
    if (!access.active()) await login();
    send(() => Response.json(stations));
    await access.read('', signal);
    send(() => new Response(null, { status }));
    await assert.rejects(access.read('/S1/reports/annual?year=2026', signal), { status });
    assert.equal(access.active(), status === 409);
  }
  assert.equal(messages.length, 2);
});

test('退出后迟到的响应、已读到响应头的正文均不能更新或注销后来者', async t => {
  const { access, login, response, send, messages } = fixture(t);
  for (const stage of ['headers', 'body']) {
    await login();
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    send(() => stage === 'headers' ? pending : { ok: true, json: () => pending });
    const old = access.read('', signal);
    await new Promise(resolve => setImmediate(resolve));
    await access.logout();
    Object.assign(response, { token: randomBytes(32).toString('base64url'), actorId: id(), username: id() });
    await login();
    finish(stage === 'headers' ? new Response(null, { status: 401 }) : stations);
    await assert.rejects(old, { name: 'AbortError' });
    assert.equal(access.active(), true);
    assert.deepEqual(messages, []);
    await access.logout();
  }
});

test('标签页暂停后再次访问也会核对过期时间，无需等待计时器', async t => {
  const { access, calls, login, response, messages } = fixture(t);
  await login();
  t.mock.method(Date, 'now', () => Date.parse(response.expiresAt) + 1);
  await assert.rejects(access.read('', signal), /登录/);
  assert.equal(messages.length, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls.at(-1).url, base + '/logout');
});

test('取消后迟到的成功登录只回收原会话，注销离线也立即移除新会话', async t => {
  const { access, login, response, messages } = fixture(t);
  const original = { ...response };
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const mock = globalThis.fetch.mock;
  mock.mockImplementationOnce(() => pending);
  const old = login();
  await access.logout();
  Object.assign(response, { username: id(), actorId: id(), token: randomBytes(32).toString('base64url') });
  await login();
  finish(Response.json(original));
  await assert.rejects(old, /无效/);
  assert.equal(mock.calls.at(-1).arguments[1].headers.Authorization, `Bearer ${original.token}`);
  assert.deepEqual(await access.read('', signal), stations);
  mock.mockImplementationOnce(async () => { throw new Error(id()); });
  const done = access.logout();
  assert.equal(access.active(), false);
  assert.equal(await done, false);
  assert.deepEqual(messages, []);
});

test('登录失败不展示响应正文或网络原文，允许重试', async t => {
  const { login, access } = fixture(t);
  const secret = id();
  for (const [status, message] of [[401, /账号或密码/], [403, /管理者/], [503, /重试/], [0, /重试/]]) {
    globalThis.fetch.mock.mockImplementationOnce(async () => {
      if (!status) throw new Error(secret);
      return new Response(secret, { status });
    });
    await assert.rejects(login(), error => message.test(error.message) && !error.message.includes(secret));
    assert.equal(access.active(), false);
  }
  await login();
  assert.equal(access.active(), true);
});
