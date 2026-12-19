import './signin.css';

export function mountSignIn(access, enter, reset) {
  const page = document.createElement('section');
  page.id = 'screen-login';
  page.setAttribute('aria-labelledby', 'login-heading');
  page.innerHTML = `
    <div class="signin-box">
      <div class="signin-brand"><img src="./mark.svg" width="34" height="34" alt="">电力云平台</div>
      <h1 id="login-heading">电站总览</h1>
      <p>使用本机管理者账号，只读查看获授权的电站。</p>
      <form method="post" autocomplete="off">
        <label>账号<input name="username" required maxlength="128" autocomplete="off" autocapitalize="none" spellcheck="false"></label>
        <label>密码<input name="password" type="password" required autocomplete="off"></label>
        <button type="submit">登录大屏</button>
        <button type="button" hidden>取消登录</button>
      </form>
      <p class="signin-status" role="status" aria-live="polite"></p>
      <p class="signin-foot">虚构数据 · 整页重载或离开页面后需重新登录</p>
    </div>`;
  document.body.append(page);
  const form = page.querySelector('form');
  const [username, password] = form.querySelectorAll('input');
  const [submit, cancel] = form.querySelectorAll('button');
  const notice = page.querySelector('.signin-status');
  const exit = document.createElement('button');
  exit.id = 'logout';
  exit.title = '退出本机管理者登录';
  exit.textContent = '退出';
  document.querySelector('.utilities').append(exit);
  let version = 0;

  function busy(value) {
    form.setAttribute('aria-busy', String(value));
    username.disabled = password.disabled = submit.disabled = value;
    submit.textContent = value ? '正在登录…' : '登录大屏';
    cancel.hidden = !value;
  }

  function lock(message) {
    version++;
    const signedIn = page.hidden;
    page.hidden = false;
    document.body.classList.add('screen-locked');
    if (signedIn) reset();
    form.reset();
    form.hidden = Boolean(access.problem);
    busy(false);
    notice.textContent = access.problem || message;
    if (!form.hidden) username.focus();
  }

  function leave(message) {
    const done = access.logout();
    lock(message);
    return done;
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || page.hidden || access.problem) return;
    const request = ++version;
    notice.textContent = '';
    const login = access.login(username.value, password.value, lock);
    form.reset();
    busy(true);
    cancel.focus();
    try {
      await login;
    } catch (error) {
      if (version === request) lock(error.message);
      return;
    }
    if (version !== request || !access.active()) return;
    page.hidden = true;
    document.body.classList.remove('screen-locked');
    enter();
    exit.focus({ preventScroll: true });
  };
  cancel.onclick = () => { void leave('已取消登录。'); };
  exit.onclick = async () => {
    const done = leave('已退出本页，正在确认服务端注销…');
    const request = version;
    const confirmed = await done;
    if (version === request) notice.textContent = confirmed ? '已退出登录。' : '已退出本页，服务端注销未确认。';
  };
  window.addEventListener('pagehide', () => { void leave('已离开大屏，请重新登录。'); });
  lock('');
}
