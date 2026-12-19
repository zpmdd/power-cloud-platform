// The persistent preference is independent of the tab's one-shot camera restore.
const key = 'screen:layout:v1';
const defaults = { monthly: true, devices: true };

export function readLayout() {
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return { value: defaults, error: '浏览器存储不可用，已使用默认布局' };
  }
  if (raw === null) return { raw, value: defaults };
  try {
    const data = JSON.parse(raw);
    if (typeof data?.monthly === 'boolean' && typeof data.devices === 'boolean' && Object.keys(data).length === 2) {
      return { raw, value: data };
    }
  } catch {
    // Keep a damaged preference untouched until the user explicitly replaces it.
  }
  return { raw, value: defaults, error: '布局数据损坏，已使用默认布局' };
}

export function writeLayout(previous, next) {
  try {
    if (previous === undefined) return '浏览器存储不可用，请重新打开布局';
    if (localStorage.getItem(key) !== previous) return '布局已在其他页面更改，请取消后重新预览';
    const raw = next ? JSON.stringify({ monthly: next.monthly, devices: next.devices }) : null;
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
    if (localStorage.getItem(key) !== raw) return '无法确认写入结果，请重新打开布局核对';
    return '';
  } catch (error) {
    return error.name === 'QuotaExceededError' ? '存储空间不足，布局未保存' : '浏览器存储不可用，布局未保存';
  }
}

export function mountPanels(resize, beforePreview, temporary = false) {
  const el = id => document.getElementById(id);
  const body = document.body.classList;
  const open = el('open-layout');
  const clean = /** @type {HTMLButtonElement} */ (el('panels'));
  const monthly = /** @type {HTMLInputElement} */ (el('layout-monthly'));
  const devices = /** @type {HTMLInputElement} */ (el('layout-devices'));
  let saved = temporary ? { value: defaults } : readLayout();
  if (temporary) el('layout-reset').title = '恢复本次登录的默认布局';
  let preview;
  let mode = 'saved';
  let revealed = false;
  let timer;

  function render() {
    const wide = !preview && mode === 'wide';
    const extra = !preview && mode === 'both';
    const showing = !preview && revealed;
    const visible = extra ? defaults : saved.value;
    body.toggle('wide', wide && !showing);
    body.toggle('hide-monthly', preview ? !monthly.checked : !visible.monthly || (wide && showing));
    body.toggle('hide-devices', preview ? !devices.checked : !visible.devices && !showing);
    const blank = !saved.value.monthly && !saved.value.devices;
    clean.disabled = Boolean(preview);
    clean.setAttribute('aria-pressed', String(wide || extra || showing));
    clean.querySelector('span').textContent = extra || showing ? '还原' : wide || blank ? '面板' : '净览';
    clean.title = preview ? '请先保存或取消布局预览' : wide || extra || showing ? '返回已保存的布局'
      : blank ? '临时显示两侧面板' : '临时收起两侧面板';
    el('hide-revealed').hidden = !showing;
    resize();
  }

  function bar(message = '', error = false) {
    clearTimeout(timer);
    const editing = Boolean(preview);
    body.toggle('editing-layout', editing);
    body.toggle('layout-notice', !editing && Boolean(message));
    open.setAttribute('aria-expanded', String(editing));
    open.title = editing ? '关闭并撤销预览' : '预览和保存单站面板布局';
    el('layout-bar').hidden = !message;
    el('layout-editor').hidden = !editing;
    el('layout-dismiss').hidden = editing;
    el('layout-hint').classList.toggle('layout-error', error);
    el('layout-hint').textContent = message;
    render();
    if (!editing && message && !error) timer = setTimeout(() => bar(), 3000);
  }

  function cancel(focus = true) {
    if (!preview) return false;
    preview = null;
    bar();
    if (focus) open.focus({ preventScroll: true });
    return true;
  }

  function commit(reset) {
    if (!preview) return;
    const value = reset ? defaults : { monthly: monthly.checked, devices: devices.checked };
    const error = !temporary && writeLayout(preview.raw, reset ? null : value);
    if (error) return bar(error, true);
    saved = { value, raw: reset ? null : JSON.stringify(value) };
    preview = null;
    mode = 'saved';
    revealed = false;
    bar(reset ? '已恢复默认布局' : temporary ? '布局仅本次登录有效' : '布局已保存到当前浏览器');
    open.focus({ preventScroll: true });
  }

  open.onclick = () => {
    if (cancel()) return;
    beforePreview();
    preview = temporary ? saved : readLayout();
    monthly.checked = preview.value.monthly;
    devices.checked = preview.value.devices;
    bar(preview.error || (temporary ? '单站布局预览 · 仅本次登录' : '单站布局预览 · 仅当前浏览器'), Boolean(preview.error));
    monthly.focus({ preventScroll: true });
  };
  monthly.onchange = devices.onchange = render;
  el('layout-save').onclick = () => commit(false);
  el('layout-reset').onclick = () => commit(true);
  el('layout-cancel').onclick = () => cancel();
  el('layout-dismiss').onclick = () => {
    bar();
    open.focus({ preventScroll: true });
  };
  clean.onclick = () => {
    if (mode !== 'saved' || revealed) mode = 'saved';
    else mode = !saved.value.monthly && !saved.value.devices ? 'both' : 'wide';
    revealed = false;
    render();
  };
  el('hide-revealed').onclick = () => {
    revealed = false;
    render();
    open.focus({ preventScroll: true });
  };
  bar(saved.error, Boolean(saved.error));
  return {
    cancel,
    resetSession() {
      saved = { value: defaults };
      preview = null;
      mode = 'saved';
      revealed = false;
      monthly.checked = devices.checked = true;
      bar();
    },
    isWide: () => mode === 'wide',
    restoreWide() {
      if (saved.value.monthly || saved.value.devices) mode = 'wide';
      render();
    },
    changeStation() {
      cancel(false);
      revealed = false;
      render();
    },
    revealDevices() {
      cancel(false);
      revealed = mode !== 'both' && (mode === 'wide' || !saved.value.devices);
      render();
    }
  };
}
