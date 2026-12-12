import '@fontsource/barlow-semi-condensed/latin-600.css';
import {
  integer, isMonth, shiftMonth, stations, deviceInfo, linkedScope, scopeURL, reconcileDevices
} from './data.js';
import { loadOnReload, saveOnReload } from './session.js';
import { mountDrawer } from './drawer.js';
import { mountRegion } from './region.js';
import { accessDenied, readStation } from './region-data.js';
import { mountChart } from './charts.js';
import { icon } from './icons.js';

const byId = id => document.getElementById(id);
const buttonById = id => /** @type {HTMLButtonElement} */ (byId(id));
const text = (id, value) => { byId(id).textContent = value; };
const pressed = (button, value) => button.setAttribute('aria-pressed', String(value));
const forButtons = (attr, fn) => document.querySelectorAll(`button[data-${attr}]`).forEach(fn);
const statusLabel = status => status === 'warning' ? '告警' : '正常';
const syncedAt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
document.querySelectorAll('[data-icon]').forEach(el => { icon(el, el.getAttribute('data-icon')); });

const station = /** @type {HTMLSelectElement} */ (byId('station'));
const month = /** @type {HTMLInputElement} */ (byId('month'));
const drawer = mountDrawer();
const region = mountRegion(enterSite, () => {
  if (drawer.isOpen()) drawer.close();
  refresh();
});
const chart = mountChart(byId('chart'), selectDay);
let site;
let sites = [];
let scene;
let report;
let activeDay = -1;
let cumulative = false;
let list = [];
let selected;
let filter = 'all';
let reading;
let detailRequest;
let activeView = 'all';
let initial = true;
let pendingDay, pendingDevice, pendingPose, pendingNight;

window.addEventListener('pagehide', () => {
  if (!site) return;
  saveOnReload({
    site: site.id, month: month.value, filter, view: activeView, pose: scene?.pose(),
    day: report?.days[activeDay]?.date, device: selected?.id, cumulative,
    night: byId('light').getAttribute('aria-pressed') === 'true',
    tagsHidden: byId('labels').hidden, wide: document.body.classList.contains('wide'),
    overview: drawer.isOpen(), regional: region.isOpen()
  });
});

function applyCamera() {
  if (!scene) return;
  if (pendingNight) byId('light').click();
  if (pendingPose) scene.restore(pendingPose);
  else if (selected) scene.focus(selected.id);
  else if (activeView !== 'all') scene.view(activeView);
  pendingPose = pendingNight = null;
}

function restorePage() {
  const saved = loadOnReload(site.id, month.value);
  if (!saved) return;
  pendingDay = saved.day;
  pendingDevice = saved.device;
  pendingPose = saved.pose;
  pendingNight = saved.night;
  activeView = saved.view;
  setFilter(saved.filter);
  if (saved.cumulative) byId('total').click();
  if (saved.tagsHidden) byId('tags').click();
  if (saved.wide) byId('panels').click();
  if (saved.regional) region.open(false);
  else if (saved.overview) byId('open-operations').click();
  forButtons('view', button => pressed(button, !pendingDevice && button.dataset.view === activeView));
  applyCamera();
}

function selectDay(index) {
  const days = report?.days;
  activeDay = days?.[index] ? index : -1;
  const day = days?.[activeDay];
  const value = cumulative ? report?.cumulative[index] : day?.kwh;
  text('day-date', day?.date.slice(5).replace('-', '/') ?? '—');
  text('day-value', day ? integer(value) : '—');
  text('version', day ? (cumulative ? '累计' : `v${day.version}`) : '');
  buttonById('prev-day').disabled = activeDay < 1;
  buttonById('next-day').disabled = !day || activeDay === days.length - 1;
  chart(report, cumulative, activeDay);
}

function renderReport(next, message = '本月暂无日报') {
  const date = report?.days[activeDay]?.date ?? pendingDay;
  if (next) pendingDay = null;
  report = next;
  const hasData = Boolean(report?.days.length);
  text('report-state', message);
  byId('report-state').hidden = hasData;
  text('actual', hasData ? integer(report.actualKwh) : '—');
  text('plan', hasData || report?.planKwh > 0 ? integer(report.planKwh) : '—');
  text('day-count', hasData ? `${report.days.length} 天` : '');
  text('rate', report?.completion == null || !hasData ? '—' : `${report.completion.toFixed(2)}%`);
  byId('progress-fill').style.width = `${Math.min(100, report?.completion ?? 0)}%`;
  text('average', hasData ? integer(report.average) : '—');
  text('hours', hasData && site.capacityMW > 0 ? (report.actualKwh / site.capacityMW / 1000).toFixed(2) : '—');
  const index = report?.days.findIndex(day => day.date === date);
  selectDay(index >= 0 ? index : (report?.days.length ?? 0) - 1);
}

byId('prev-day').onclick = () => selectDay(activeDay - 1);
byId('next-day').onclick = () => selectDay(activeDay + 1);
for (const id of ['daily', 'total']) {
  byId(id).onclick = () => {
    cumulative = id === 'total';
    pressed(byId('daily'), !cumulative);
    pressed(byId('total'), cumulative);
    byId('chart').setAttribute('aria-label', `${cumulative ? '累计' : '逐日'}发电量，可在下方切换查看数值`);
    selectDay(activeDay);
  };
}

function setFilter(next) {
  filter = next;
  forButtons('filter', button => pressed(button, button.dataset.filter === filter));
  let visible = 0;
  for (const row of byId('devices').querySelectorAll('button')) {
    row.hidden = filter !== 'all' && filter !== row.dataset.status;
    if (!row.hidden) visible++;
  }
  if (list.length) {
    byId('assets-state').hidden = visible > 0;
    text('assets-state', '没有匹配的设备');
  }
}

function displaySelection(scroll = false) {
  for (const row of byId('devices').querySelectorAll('button')) {
    const active = selected?.id === row.dataset.id;
    pressed(row, active);
    if (scroll && active) row.scrollIntoView({ block: 'nearest' });
  }
  byId('selection').hidden = !selected;
  if (!selected) return;
  icon(byId('selected-icon'), selected.type);
  byId('selection').dataset.status = selected.status;
  text('selected-name', selected.name);
  text('selected-status', statusLabel(selected.status));
  text('selected-code', selected.id);
  text('selected-type', selected.type);
}

function chooseDevice(id) {
  const device = list.find(item => item.id === id);
  if (!device) return;
  selected = device;
  if (filter !== 'all' && filter !== device.status) setFilter('all');
  displaySelection(true);
  forButtons('view', button => pressed(button, false));
  scene?.focus(device.id);
  if (matchMedia('(max-width: 920px), (max-height: 520px)').matches) window.scrollTo({ top: 0 });
  readDetail(device, true);
}

async function readDetail(device, loading = false) {
  detailRequest?.abort();
  detailRequest = new AbortController();
  const { signal } = detailRequest;
  if (loading) {
    byId('retry-detail').hidden = true;
    text('selected-model', '读取中');
  }
  try {
    const info = await deviceInfo(site.id, device.id, signal);
    if (signal.aborted) return;
    text('selected-model', info.model);
    byId('retry-detail').hidden = true;
  } catch (error) {
    if (signal.aborted) return;
    text('selected-model', accessDenied(error) ? '无访问权限' : '读取失败');
    byId('retry-detail').hidden = false;
  }
}

function showView(view = 'all') {
  activeView = view;
  pendingPose = pendingDevice = null;
  detailRequest?.abort();
  selected = null;
  displaySelection();
  forButtons('view', button => pressed(button, button.dataset.view === view));
  scene?.view(view);
}

function renderDevices(items, message = '本站暂无设备') {
  const container = byId('devices');
  const { current, changed, selectionLost } = reconcileDevices(list, items, selected?.id ?? pendingDevice);
  if (current) readDetail(current, Boolean(pendingDevice));
  if (items) pendingDevice = null;
  if (!changed && list.length) return;
  if (selectionLost && (selected || items)) showView();
  selected = current;
  const scrollTop = container.scrollTop;
  list = items ?? [];
  container.replaceChildren();
  byId('assets-state').hidden = list.length > 0;
  text('assets-state', message);
  forButtons('filter', button => {
    const type = button.dataset.filter;
    const count = type === 'all' ? list.length : list.filter(d => d.status === type).length;
    button.querySelector('strong').textContent = items ? count : '—';
    button.disabled = list.length === 0;
  });
  for (const device of list) {
    const row = document.createElement('button');
    row.dataset.status = device.status;
    row.dataset.id = device.id;
    row.innerHTML = '<i></i><span class="device-name"></span><span class="state"></span><i></i>';
    icon(row.firstElementChild, device.type);
    icon(row.lastElementChild, 'right');
    row.querySelector('.device-name').textContent = device.name;
    row.querySelector('.state').textContent = statusLabel(device.status);
    row.onclick = () => chooseDevice(device.id);
    container.append(row);
  }
  scene?.setDevices(list, selected?.id);
  setFilter(filter);
  displaySelection();
  container.scrollTop = scrollTop;
}

forButtons('filter', button => { button.onclick = () => setFilter(button.dataset.filter); });
byId('retry-detail').onclick = () => readDetail(selected, true);
byId('close').onclick = () => showView();

function setSync(state, message) {
  byId('sync').dataset.state = state;
  text('sync', message);
  buttonById('refresh').disabled = state === 'busy';
}

function updateLink() {
  if (!site) return;
  const next = scopeURL(location.href, site.id, month.value);
  if (next.href !== location.href) history.replaceState(history.state, '', next);
}

function resetSite(next) {
  pendingDay = pendingDevice = pendingPose = null;
  activeView = 'all';
  site = next;
  setFilter('all');
  detailRequest?.abort();
  renderDevices(null, '读取设备中');
  renderReport(null, '读取月报中');
  text('capacity', site?.capacityMW ?? '—');
  scene?.setStation(site?.id);
  forButtons('view', button => pressed(button, button.dataset.view === 'all'));
}

function enterSite(id) {
  const next = sites.find(candidate => candidate.id === id);
  if (!next) return;
  if (region.isOpen()) region.close();
  if (site?.id !== id) {
    resetSite(next);
    station.value = id;
    updateLink();
  }
  refresh();
}

station.onchange = () => enterSite(station.value);

function clearScope(message) {
  sites = [];
  if (drawer.isOpen()) drawer.close();
  drawer.update(null, month.value);
  resetSite(null);
  station.replaceChildren(new Option(message, ''));
  station.disabled = true;
  renderReport(null, message);
  renderDevices(null, message);
  region.clear(message);
  setSync('error', message);
}

async function refresh() {
  reading?.abort();
  reading = new AbortController();
  const { signal } = reading;
  setSync('busy', '读取中');
  if (report?.month !== month.value) renderReport(null, '读取月报中');
  drawer.prepare(site, month.value);
  // Re-check scope before requesting any site's data. Never carry a revoked station
  // or a stale station option into the region overview.
  let visible;
  try {
    visible = await stations(signal);
  } catch (error) {
    if (signal.aborted) return;
    if (accessDenied(error)) clearScope('无访问权限');
    else if (!site) clearScope('电站读取失败');
    else {
      if (!report) renderReport(null, '站点读取失败，请刷新');
      if (!list.length) renderDevices(null, '站点读取失败，请刷新');
      if (drawer.isOpen() && buttonById('open-operations').disabled) drawer.close();
      region.clear('站点读取失败，请刷新');
      setSync('error', '同步失败 · 数据未更新');
    }
    return;
  }
  if (signal.aborted) return;
  if (!visible.length) return clearScope('暂无可见电站');
  const scope = linkedScope(location.search, visible);
  if (scope.warning) {
    text('link-warning', `链接中的${scope.warning}不可用，已采用默认值`);
    byId('link-warning').hidden = false;
    setTimeout(() => { byId('link-warning').hidden = true; }, 6500);
  }
  if (JSON.stringify(visible) !== JSON.stringify(sites)) {
    sites = visible;
    station.replaceChildren(...sites.map(s => new Option(s.name, s.id)));
  }
  const next = sites.find(s => s.id === scope.site.id);
  if (site?.id !== next.id) {
    resetSite(next);
  } else {
    site = next;
    text('capacity', site.capacityMW ?? '—');
  }
  drawer.update(site, month.value);
  station.disabled = false;
  station.value = site.id;
  updateLink();
  if (initial) {
    initial = false;
    restorePage();
  }
  const request = readStation(site.id, month.value, signal);
  const regionReady = region.update(sites, month.value, signal, site.id, request);
  const { monthly, assets, denied, conflict } = await request;
  const allAvailable = await regionReady;
  if (signal.aborted) return;
  if (denied) {
    if (drawer.isOpen()) drawer.close();
    drawer.update(null, month.value);
    renderDevices(null, '无访问权限');
    renderReport(null, '无访问权限');
    text('capacity', '—');
    setSync('error', '无访问权限');
    return;
  }
  const ok = monthly.status === 'fulfilled' && assets.status === 'fulfilled';
  if (monthly.status === 'fulfilled') {
    if (JSON.stringify(report) !== JSON.stringify(monthly.value)) renderReport(monthly.value);
  } else if (!report) renderReport(null, '月报读取失败，请刷新');
  if (assets.status === 'fulfilled') renderDevices(assets.value);
  else if (!list.length) renderDevices(null, '设备读取失败，请刷新');
  const kept = (monthly.status === 'rejected' && report) || (assets.status === 'rejected' && list.length);
  if (conflict) setSync('error', '版本冲突，请刷新');
  else if (!ok) setSync('error', kept ? '同步失败 · 部分数据未更新' : '同步失败');
  else if (!allAvailable) setSync('error', '部分站点未更新');
  else setSync('ready', `${syncedAt.format(new Date())} 已同步`);
}

function setMonth(value) {
  if (isMonth(value)) {
    if (region.isOpen()) region.clear('正在读取区域数据');
    month.value = value;
    text('display-month', value.replace('-', ' 年 ') + ' 月');
    updateLink();
    refresh();
  } else {
    month.value = month.defaultValue;
  }
  month.defaultValue = month.value;
}

month.onchange = () => setMonth(month.value);
byId('prev-month').onclick = () => setMonth(shiftMonth(month.value, -1));
byId('next-month').onclick = () => setMonth(shiftMonth(month.value, 1));
byId('refresh').onclick = refresh;
setMonth(linkedScope(location.search, []).month);
setInterval(() => {
  if (!document.hidden && !buttonById('refresh').disabled) refresh();
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});

byId('fullscreen').hidden = !document.fullscreenEnabled;
byId('fullscreen').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    setSync('error', '浏览器未允许全屏');
  }
};
document.addEventListener('fullscreenchange', () => {
  const button = byId('fullscreen');
  button.title = document.fullscreenElement ? '退出全屏' : '全屏';
  button.setAttribute('aria-label', button.title);
  icon(button.querySelector('i'), document.fullscreenElement ? 'shrink' : 'expand');
});

byId('panels').onclick = () => {
  const clean = document.body.classList.toggle('wide');
  const button = byId('panels');
  pressed(button, clean);
  button.title = clean ? '显示两侧面板' : '收起两侧面板';
  button.querySelector('span').textContent = clean ? '面板' : '净览';
  scene?.resize();
};
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (region.isOpen()) region.close();
  else if (drawer.isOpen()) drawer.close();
  else if (!document.fullscreenElement) showView();
});

function sceneState(message) {
  byId('guide').hidden = !message;
  text('scene-hint', message);
  byId('retry-scene').hidden = !message;
  document.body.classList.toggle('no-scene', Boolean(message));
}

async function initScene() {
  try {
    const { createScene } = await import('./scene.js');
    scene = createScene(byId('viewport'), byId('labels'), chooseDevice, showView, sceneState);
    scene.setStation(site?.id);
    scene.setDevices(list, selected?.id);
    applyCamera();
    sceneState('');
  } catch (error) {
    console.error('三维场景初始化失败', error);
    sceneState('三维场景不可用，请检查 WebGL 2 支持');
  }
}
byId('retry-scene').onclick = () => location.reload();
byId('light').onclick = () => {
  if (!scene) return;
  const night = scene.toggleLight();
  const button = byId('light');
  icon(button.querySelector('i'), night ? 'sun' : 'moon');
  button.querySelector('span').textContent = night ? '日景' : '夜景';
  button.setAttribute('aria-label', night ? '切换日景' : '切换夜景');
  pressed(button, night);
};
byId('tags').onclick = () => {
  byId('labels').hidden = !byId('labels').hidden;
  pressed(byId('tags'), !byId('labels').hidden);
  scene?.resize();
};
forButtons('view', button => { button.onclick = () => showView(button.dataset.view); });
byId('closer').onclick = () => scene?.zoom(0.8);
byId('farther').onclick = () => scene?.zoom(1.25);
byId('home').onclick = () => showView();
initScene();
