// Local sessions stay in this page. Never forward a bearer or a sign-in body on a redirect.
/** @type {RequestInit} */
const privateRequest = {
  credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store'
};
const expired = '登录已失效，请重新登录。';
const denied = '电站访问权限已变化，请重新登录。';
const offline = '无法连接本机账号服务，请检查服务后重试。';
const invalid = '登录回执无效，请重新登录。';

export function accountBase(raw) {
  if (typeof raw !== 'string') return null;
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/api$/.exec(raw);
  return match && Number(match[1]) <= 65535 ? raw : null;
}

async function revoke(base, token) {
  try {
    const response = await fetch(base + '/logout', {
      ...privateRequest, method: 'POST', keepalive: true, signal: AbortSignal.timeout(5000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}'
    });
    return response.status === 401 || (response.ok && (await response.json())?.ok === true);
  } catch {
    return false;
  }
}

export function createAccess(mode, rawBase, origin = globalThis.location?.origin) {
  const screenOrigin = 'http://127.0.0.1:3102';
  const local = origin === screenOrigin || (mode !== undefined && mode !== '' && mode !== 'demo');
  const base = mode === 'local' && (origin === undefined || origin === screenOrigin) && accountBase(rawBase);
  const problem = local && !base ? '账号模式配置无效，请检查启动设置并从本机 3102 端口进入。' : '';
  let current;
  let attempt;

  function logout() {
    attempt?.abort();
    attempt = undefined;
    const previous = current;
    current = undefined;
    if (!previous) return Promise.resolve(true);
    clearTimeout(previous.timer);
    previous.controller.abort();
    const token = previous.token;
    previous.token = '';
    return revoke(base, token);
  }

  function end(message) {
    if (!current) return;
    const notify = current.onEnd;
    void logout();
    notify(message);
  }

  function active() {
    if (current && Date.now() >= current.expiresAt) end(expired);
    return !local || Boolean(current);
  }

  async function login(username, password, onEnd) {
    if (!base || attempt || current) throw new Error(problem || invalid);
    if (!username.trim() || !password.trim()) throw new Error('请填写账号和密码。');
    const controller = new AbortController();
    attempt = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    try {
      const response = await fetch(base + '/login', {
        ...privateRequest, method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }), signal
      }).catch(() => { throw new Error(offline); });
      if (!response.ok) {
        if (response.status === 403) throw new Error('需要有电站权限的本机管理者账号。');
        if ([400, 401].includes(response.status)) throw new Error('账号或密码有误，请重试。');
        throw new Error(offline);
      }
      const data = await response.json().catch(() => null);
      const token = data?.token;
      if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw new Error(invalid);
      const expiresAt = typeof data.expiresAt === 'string' ? Date.parse(data.expiresAt) : NaN;
      const grants = data.stations;
      if (signal.aborted || data.username !== username || typeof data.actorId !== 'string' ||
          !/^[a-f0-9]{32}$/.test(data.actorId) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() ||
          !Array.isArray(grants) || !grants.every(id => id === 'S1' || id === 'S2') ||
          new Set(grants).size !== grants.length) {
        void revoke(base, token);
        throw new Error(invalid);
      }
      if (data.role !== 'manager' || !grants.length) {
        void revoke(base, token);
        throw new Error('需要有电站权限的本机管理者账号。');
      }
      current = {
        token, controller, expiresAt, onEnd, grants, visible: null,
        timer: setTimeout(() => {
          if (current?.controller === controller) end(expired);
        }, expiresAt - Date.now())
      };
    } finally {
      if (attempt === controller) attempt = undefined;
    }
  }

  async function read(path, signal) {
    const url = '/api/stations' + path;
    if (!local) {
      const response = await fetch(url, {
        headers: { 'X-Demo-Role': 'manager' }, cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
      });
      if (!response.ok) throw Object.assign(new Error(`接口返回 ${response.status}`), { status: response.status });
      return response.json();
    }

    if (!active()) throw new Error(problem || expired);
    const session = current;
    // A link is not a grant. Require both the login scope and this session's live station list.
    if (path && (!/^\/S[12]\//.test(path) || !session.visible?.includes(path.split('/')[1]) ||
        new URL(base + '/stations' + path).pathname !== '/api/stations' + path.split('?')[0])) {
      throw Object.assign(new Error(denied), { status: 403 });
    }
    const request = AbortSignal.any([signal, session.controller.signal, AbortSignal.timeout(10000)]);
    function check() {
      request.throwIfAborted();
      if (session !== current || !active()) throw new Error(expired);
    }
    check();
    const response = await fetch(base + '/stations' + path, {
      ...privateRequest, headers: { Authorization: `Bearer ${session.token}` }, signal: request
    }).catch(() => { throw new Error(offline); });
    check();
    if (response.status === 401 || response.status === 403) end(response.status === 401 ? expired : denied);
    if (!response.ok) throw Object.assign(new Error(`接口返回 ${response.status}`), { status: response.status });
    const data = await response.json();
    check();
    if (!path) {
      const ids = Array.isArray(data) ? data.map(site => site?.id) : [];
      if (!ids.length || ids.some(id => !session.grants.includes(id)) || new Set(ids).size !== ids.length ||
          session.visible?.some(id => !ids.includes(id))) {
        end(denied);
        throw new Error(denied);
      }
      session.visible = ids;
    }
    return data;
  }

  return { local, problem, login, logout, active, read };
}
