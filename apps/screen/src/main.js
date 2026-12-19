import '@fontsource/barlow-semi-condensed/latin-600.css';
import {
  amount, integer, rate, isMonth, shiftMonth, stations, deviceInfo, DeviceMismatch, reconcileDevices,
  deviceMatches, deviceSummary, InvalidDeviceList, access
} from './data.js';
import { mountSignIn } from './signin.js';
import { readAddress, writeAddress } from './navigation.js';
import { loadOnReload, saveOnReload } from './session.js';
import { mountPanels } from './panels.js';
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
const guide = byId('guide');
guide.setAttribute('role', 'status');
document.querySelector('.scene-toolbar').after(guide);
const assetLabel = document.querySelector('.assets .heading span');
assetLabel.setAttribute('role', 'status');
const typeButtons = document.createElement('div');
typeButtons.className = 'device-types';
typeButtons.setAttribute('role', 'group');
typeButtons.setAttribute('aria-label', '按设备类型筛选，数量单位为台');
byId('devices').before(typeButtons);
const drawer = mountDrawer(refresh, showWarnings);
const region = mountRegion(enterSite, () => {
  if (drawer.isOpen()) drawer.close();
  detailRequest?.abort();
  updateLink(true);
  refresh();
});
const chart = mountChart(byId('chart'), selectDay);
let site;
let sites = [];
let scene;
let graphicsIssue = '';
let rosterIssue = '正在读取设备台账';
let modelIssue = rosterIssue;
let report;
let activeDay = -1;
let cumulative = false;
let list = [];
let summary = deviceSummary(list);
let selected;
let filter = 'all';
let typeFilter = null;
let reading;
let detailRequest;
let activeView = 'all';
let initial = true;
let sessionVersion = 0;
let pendingDay, pendingDevice, pendingPose, pendingNight;
let warningTimer;
let fullscreenNotice;
const panels = mountPanels(() => scene?.resize(), () => {
  if (drawer.isOpen()) drawer.close();
}, access.local);

function linkWarning(message = '') {
  clearTimeout(warningTimer);
  text('link-warning', message);
  byId('link-warning').hidden = !message;
  if (message && site) warningTimer = setTimeout(() => { byId('link-warning').hidden = true; }, 6500);
}

window.addEventListener('pagehide', () => {
  reading?.abort();
  detailRequest?.abort();
  if (!site || access.local) return;
  saveOnReload({
    site: site.id, month: month.value, filter, typeFilter, view: activeView, pose: scene?.pose(),
    day: report?.days[activeDay]?.date, device: selected?.id, cumulative,
    night: byId('light').getAttribute('aria-pressed') === 'true',
    tagsHidden: byId('labels').hidden, wide: panels.isWide(),
    overview: drawer.isOpen(), regional: region.isOpen()
  });
});

function applyCamera() {
  if (!scene || modelIssue || graphicsIssue) return;
  if (pendingNight) byId('light').click();
  pendingNight = null;
  if (pendingDevice) return;
  if (pendingPose) scene.restore(pendingPose);
  else if (selected) scene.focus(selected.id);
  else if (activeView !== 'all') scene.view(activeView);
  pendingPose = null;
}

function restorePage(scope) {
  pendingDevice = scope.device ?? null;
  if (access.local) return;
  const saved = loadOnReload(site.id, month.value, pendingDevice);
  if (!saved || scope.deviceWarning) return;
  pendingDay = saved.day;
  pendingPose = saved.pose;
  pendingNight = saved.night;
  activeView = saved.view;
  setFilter(saved.filter, saved.typeFilter);
  if (saved.cumulative) byId('total').click();
  if (saved.tagsHidden) byId('tags').click();
  if (saved.wide) panels.restoreWide();
  if (saved.regional && history.state?.screenRegion == null && !region.isOpen()) region.open(false);
  if (saved.overview && !region.isOpen()) drawer.open();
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
  const hasData = Boolean(report?.hasData);
  text('report-state', message);
  byId('report-state').hidden = hasData;
  text('actual', amount(report?.actual));
  text('plan', amount(report?.plan));
  text('day-count', hasData ? `已报 ${report.days.length} 天` : '');
  text('rate', rate(report?.completion));
  byId('rate').title = '当月已报发电量 ÷ 整月计划。仅在有日报且计划大于 0 时计算。';
  byId('progress-fill').style.width = `${Math.min(100, report?.completion ?? 0)}%`;
  text('average', amount(report?.average));
  text('hours', hasData && site.capacityMW > 0 ? (report.actual / site.capacityMW / 1000).toFixed(2) : '—');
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

function syncSelectionFilter() {
  byId('selection-filter').hidden = !selected || !list.length || deviceMatches(selected, filter, typeFilter);
}

function setFilter(next, type = null) {
  filter = next;
  typeFilter = type;
  const warnings = filter === 'warning';
  forButtons('filter', button => pressed(button, (type == null || warnings) && button.dataset.filter === filter));
  typeButtons.classList.toggle('warning-types', warnings);
  if (typeButtons.firstChild) {
    typeButtons.firstChild.textContent = warnings ? '告警台数' : '分类台数';
    typeButtons.setAttribute('aria-label', warnings ? '按类型筛选告警设备，数量单位为台' : '按设备类型筛选，数量单位为台');
  }
  for (const button of typeButtons.querySelectorAll('button')) {
    const key = button.dataset.type;
    const group = summary.types.get(key);
    button.querySelector('strong').textContent = String(warnings ? group.warnings : group.total);
    button.title = warnings ? `${key}告警 ${group.warnings} 台，共 ${group.total} 台` : `${key} ${group.total} 台`;
    button.setAttribute('aria-label', button.title);
    pressed(button, key === type);
  }
  const container = byId('devices');
  container.scrollTop = 0;
  let visible = 0;
  for (const row of container.querySelectorAll('button')) {
    row.hidden = !deviceMatches(row.dataset, filter, typeFilter);
    if (!row.hidden) visible++;
  }
  container.hidden = visible === 0;
  syncSelectionFilter();
  if (list.length) {
    byId('assets-state').hidden = visible > 0;
    text('assets-state', warnings ? (type ? '该类型暂无告警设备' : '本站暂无告警设备') : '没有匹配的设备');
  }
}

function renderTypes() {
  if (!summary.types.has(typeFilter)) typeFilter = null;
  typeButtons.replaceChildren();
  if (!summary.types.size) return;
  typeButtons.append(document.createElement('span'));
  for (const type of summary.types.keys()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.type = type;
    button.setAttribute('aria-controls', 'devices');
    const name = document.createElement('span');
    name.textContent = type;
    button.append(name, document.createElement('strong'));
    button.onclick = () => setFilter(filter === 'warning' ? 'warning' : 'all', typeFilter === type ? null : type);
    typeButtons.append(button);
  }
}

function showWarnings(type) {
  const matches = list.filter(device => deviceMatches(device, 'warning', type));
  if (!matches.length || region.isOpen()) return;
  drawer.close();
  panels.revealDevices();
  setFilter('warning', type);
  const first = /** @type {HTMLButtonElement | null} */ (byId('devices').querySelector('button:not([hidden])'));
  first?.focus({ preventScroll: true });
  if (matches.length === 1) chooseDevice(matches[0].id);
  else first?.scrollIntoView({ block: 'nearest' });
}

function displaySelection(scroll = false) {
  for (const row of byId('devices').querySelectorAll('button')) {
    const active = selected?.id === row.dataset.id;
    pressed(row, active);
    if (scroll && active) row.scrollIntoView({ block: 'nearest' });
  }
  byId('selection').hidden = !selected;
  syncSelectionFilter();
  if (!selected) {
    for (const field of ['name', 'status', 'code', 'type', 'model']) text('selected-' + field, '');
    byId('selected-icon').replaceChildren();
    delete byId('selection').dataset.status;
    byId('retry-detail').hidden = true;
    return;
  }
  icon(byId('selected-icon'), selected.type);
  byId('selection').dataset.status = selected.status;
  text('selected-name', selected.name);
  text('selected-status', statusLabel(selected.status));
  text('selected-code', selected.id);
  text('selected-type', selected.type);
}

function chooseDevice(id) {
  const device = list.find(item => item.id === id);
  if (!device || region.isOpen()) return;
  pendingPose = pendingDevice = null;
  selected = device;
  linkWarning();
  updateLink(true);
  if (!deviceMatches(device, filter, typeFilter)) setFilter('all');
  displaySelection(true);
  forButtons('view', button => pressed(button, false));
  if (!modelIssue) scene?.focus(device.id);
  if (matchMedia('(max-width: 920px), (max-height: 520px)').matches) window.scrollTo({ top: 0 });
  readDetail(device, true);
}

async function readDetail(device, loading = false) {
  if (!device || !site || selected?.id !== device.id || region.isOpen()) return;
  detailRequest?.abort();
  detailRequest = new AbortController();
  const { signal } = detailRequest;
  const stationId = site.id;
  const stale = () => signal.aborted || stationId !== site?.id || selected?.id !== device.id || region.isOpen();
  if (loading) {
    byId('retry-detail').hidden = true;
    text('selected-model', '读取中');
  }
  try {
    const info = await deviceInfo(stationId, device.id, signal);
    if (stale()) return;
    text('selected-model', info.model);
    byId('retry-detail').hidden = true;
  } catch (error) {
    if (stale()) return;
    if (accessDenied(error) || error.status === 404 || error instanceof DeviceMismatch) {
      clearSelection();
      updateLink();
      linkWarning(accessDenied(error) ? '无权查看该设备，已取消选择' : '本站未找到匹配的设备详情，已取消选择');
      return;
    }
    text('selected-model', error.status === 409 ? '版本冲突，请刷新' : '读取失败');
    byId('retry-detail').hidden = false;
  }
}

function clearSelection(view = 'all') {
  activeView = view;
  pendingPose = pendingDevice = null;
  detailRequest?.abort();
  selected = null;
  displaySelection();
  forButtons('view', button => pressed(button, button.dataset.view === view));
  if (!modelIssue) scene?.view(view);
}

function showView(view = 'all') {
  clearSelection(view);
  updateLink(true);
}

function syncDevice(deviceId) {
  if ((selected?.id ?? pendingDevice ?? null) === (deviceId ?? null)) return;
  clearSelection();
  pendingDevice = deviceId;
}

function deviceFailure(reason, keepArchive = false) {
  detailRequest?.abort();
  if (!keepArchive) {
    pendingDevice = selected?.id ?? pendingDevice;
    selected = null;
  }
  renderDevices(null, reason + '，请刷新', keepArchive && Boolean(selected));
}

function renderDevices(items, message = '本站暂无设备', keepArchive = false) {
  summary = deviceSummary(items ?? []);
  drawer.renderWarnings(items ? summary : null, message);
  assetLabel.textContent = items ? `当前台账 · ${summary.types.size} 类` : '当前台账';
  const container = byId('devices');
  const locating = Boolean(pendingDevice);
  const { current, changed, selectionLost } = reconcileDevices(list, items, selected?.id ?? pendingDevice);
  if (items) pendingDevice = null;
  if (!keepArchive && selectionLost && (selected || items)) {
    clearSelection();
    updateLink();
    if (items) linkWarning('本站设备清单中没有该编号，未定位设备');
  }
  if (!keepArchive) selected = current;
  if (current) readDetail(current, locating || !byId('selected-model').textContent);
  if (!changed && list.length && !locating) return;
  const scrollTop = container.scrollTop;
  list = items ?? [];
  container.replaceChildren();
  renderTypes();
  byId('assets-state').hidden = list.length > 0;
  text('assets-state', message);
  forButtons('filter', button => {
    const type = button.dataset.filter;
    const count = type === 'all' ? summary.total : type === 'warning' ? summary.warnings : summary.total - summary.warnings;
    button.querySelector('strong').textContent = items ? String(count) : '—';
    button.disabled = list.length === 0;
  });
  for (const device of list) {
    const row = document.createElement('button');
    row.dataset.status = device.status;
    row.dataset.type = device.type;
    row.dataset.id = device.id;
    row.innerHTML = '<i></i><span class="device-name"></span><span class="state"></span><i></i>';
    icon(row.firstElementChild, device.type);
    icon(row.lastElementChild, 'right');
    row.querySelector('.device-name').textContent = device.name;
    row.querySelector('.state').textContent = statusLabel(device.status);
    row.onclick = () => chooseDevice(device.id);
    container.append(row);
  }
  rosterIssue = items ? '' : message;
  const modelChanged = syncModel();
  if (locating && current && !deviceMatches(current, filter, typeFilter)) setFilter('all');
  else setFilter(filter, typeFilter);
  if (!locating) container.scrollTop = scrollTop;
  const located = locating && Boolean(current);
  if (keepArchive) {
    // A temporary station-list error preserves the open file, never its live status.
    byId('selection').dataset.status = 'pending';
    text('selected-status', '状态待核');
    if (byId('selected-model').textContent === '读取中') text('selected-model', '—');
    byId('retry-detail').hidden = true;
  } else displaySelection(located && !matchMedia('(max-width: 920px), (max-height: 520px)').matches);
  if (located) forButtons('view', button => pressed(button, false));
  if (located || modelChanged) applyCamera();
}

forButtons('filter', button => { button.onclick = () => setFilter(button.dataset.filter); });
byId('retry-detail').onclick = () => readDetail(selected, true);
byId('close').onclick = () => showView();

function setSync(state, message) {
  clearTimeout(fullscreenNotice?.timer);
  fullscreenNotice = null;
  byId('sync').dataset.state = state;
  text('sync', message);
  buttonById('refresh').disabled = state === 'busy';
}

function updateLink(push = false) {
  writeAddress(window, {
    station: site?.id, month: month.value, device: selected?.id ?? pendingDevice, regional: region.isOpen()
  }, push && !access.local);
}

function resetSite(next) {
  linkWarning();
  if (site || !next) panels.changeStation();
  detailRequest?.abort();
  selected = null;
  pendingDay = pendingDevice = pendingPose = null;
  activeView = 'all';
  site = next;
  document.body.classList.toggle('needs-station', !site);
  if (site) station.removeAttribute('aria-describedby');
  else station.setAttribute('aria-describedby', 'link-warning');
  setFilter('all');
  renderDevices(null, '读取设备中');
  renderReport(null, '读取月报中');
  text('capacity', site?.capacityMW ?? '—');
  forButtons('view', button => pressed(button, button.dataset.view === 'all'));
}

function enterSite(id) {
  const next = sites.find(candidate => candidate.id === id);
  if (!next) return;
  if (region.isOpen()) region.close(false);
  if (site?.id !== id) {
    resetSite(next);
    station.value = id;
  }
  updateLink(true);
  refresh();
}

station.onchange = () => enterSite(station.value);

function clearScope(message, choices = []) {
  sites = choices;
  if (region.isOpen()) region.close(false);
  if (drawer.isOpen()) drawer.close();
  drawer.clear();
  resetSite(null);
  const prompt = new Option(choices.length ? '请选择电站' : message, '');
  prompt.disabled = true;
  station.replaceChildren(prompt, ...choices.map(s => new Option(s.name, s.id)));
  station.value = '';
  station.disabled = !choices.length;
  renderReport(null, message);
  renderDevices(null, message);
  region.clear(message);
  linkWarning(message);
  setSync('error', choices.length ? '请选择电站' : message);
}

async function refresh() {
  if (!access.active()) return;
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
    else if (access.local) clearScope('电站清单暂不可用，请刷新重试');
    else if (!site) clearScope('电站读取失败');
    else {
      if (!report) renderReport(null, '站点读取失败，请刷新');
      deviceFailure('站点读取失败', true);
      if (drawer.isOpen() && buttonById('open-operations').disabled) drawer.close();
      if (drawer.isOpen()) drawer.unavailable('电站读取失败，请联合刷新');
      region.clear('站点读取失败，请刷新');
      setSync('error', '同步失败 · 数据未更新');
    }
    return;
  }
  if (signal.aborted) return;
  if (!visible.length) return clearScope('暂无可见电站');
  const scope = readAddress(window, visible);
  if (month.value !== scope.month) displayMonth(scope.month);
  if (!scope.site) {
    return clearScope(scope.deviceWarning ?? '链接中的电站未匹配，请在上方手动选择电站', visible);
  }
  if (station.options.length !== visible.length || JSON.stringify(visible) !== JSON.stringify(sites)) {
    sites = visible;
    station.replaceChildren(...sites.map(s => new Option(s.name, s.id)));
  }
  const next = sites.find(s => s.id === scope.site.id);
  if (site?.id !== next.id || site.trial !== next.trial) {
    resetSite(next);
  } else {
    site = next;
    text('capacity', site.capacityMW ?? '—');
  }
  station.disabled = false;
  station.value = site.id;
  if (scope.deviceWarning) linkWarning(scope.deviceWarning);
  else if (scope.warning) linkWarning(`链接中的${scope.warning}不可用，已采用默认值`);
  if (initial) {
    initial = false;
    restorePage(scope);
    if (!scene) initScene();
  } else syncDevice(scope.device);
  updateLink();
  const request = readStation(site.id, month.value, signal);
  const regionReady = region.update(sites, month.value, signal, site.id, request);
  // Commit the monthly panel and the open drawer together after the same refresh.
  const [{ monthly, assets, denied, conflict }, allAvailable, overview] = await Promise.all([
    request, regionReady, drawer.start(site, month.value, signal)
  ]);
  if (signal.aborted) return;
  if (denied) {
    if (drawer.isOpen()) drawer.close();
    drawer.clear();
    if (selected || pendingDevice) {
      clearSelection();
      updateLink();
      linkWarning('无权查看本站设备，已取消选择');
    }
    renderDevices(null, '无访问权限');
    renderReport(null, '无访问权限');
    text('capacity', '—');
    setSync('error', '无访问权限');
    return;
  }
  const ok = monthly.status === 'fulfilled' && assets.status === 'fulfilled';
  if (monthly.status === 'fulfilled') {
    if (JSON.stringify(report) !== JSON.stringify(monthly.value)) renderReport(monthly.value);
  } else if (!report || access.local) renderReport(null, '月报读取失败，请刷新');
  if (assets.status === 'fulfilled') renderDevices(assets.value);
  else if (assets.reason?.status === 409) deviceFailure('版本冲突');
  else deviceFailure(assets.reason instanceof InvalidDeviceList ? '设备读取失败，台账无效' : '设备读取失败');
  const issue = drawer.renderOverview(overview, monthly.status === 'fulfilled' ? monthly.value : null);
  const kept = monthly.status === 'rejected' && report;
  if (conflict) setSync('error', '版本冲突，请刷新');
  else if (!ok) setSync('error', kept ? '同步失败 · 部分数据未更新' : '同步失败');
  else if (!allAvailable) setSync('error', '部分站点未更新');
  else if (issue) setSync('error', issue);
  else setSync('ready', `${syncedAt.format(new Date())} 已同步`);
}

function displayMonth(value) {
  month.defaultValue = month.value = value;
  text('display-month', value.replace('-', ' 年 ') + ' 月');
}

function setMonth(value) {
  if (!isMonth(value)) {
    month.value = month.defaultValue;
    return;
  }
  if (region.isOpen()) region.clear('正在读取区域数据');
  displayMonth(value);
  updateLink(true);
  refresh();
}

function followAddress() {
  if (!access.active()) return;
  detailRequest?.abort();
  linkWarning();
  const scope = readAddress(window, sites);
  if (!site) document.body.classList.add('needs-station');
  if (drawer.isOpen() && (scope.regional || site?.id !== scope.site?.id)) drawer.close();
  displayMonth(scope.month);
  if (site && site.id !== scope.site?.id) {
    resetSite(null);
    station.value = '';
    station.disabled = true;
  } else if (site) syncDevice(scope.device);
  if (scope.regional) region.open(false);
  else if (region.isOpen()) region.close(false);
  refresh();
}

month.onchange = () => setMonth(month.value);
byId('prev-month').onclick = () => setMonth(shiftMonth(month.value, -1));
byId('next-month').onclick = () => setMonth(shiftMonth(month.value, 1));
byId('refresh').onclick = refresh;
window.addEventListener('popstate', followAddress);
window.addEventListener('pageshow', event => {
  if (event.persisted) followAddress();
});
function leaveAccount() {
  sessionVersion++;
  reading?.abort();
  detailRequest?.abort();
  initial = true;
  pendingNight = null;
  if (scene && byId('light').getAttribute('aria-pressed') === 'true') toggleLight();
  byId('labels').hidden = false;
  pressed(byId('tags'), true);
  if (cumulative) byId('daily').click();
  clearScope('请重新登录');
  panels.resetSession();
  document.body.classList.remove('needs-station');
  linkWarning();
  month.defaultValue = month.value = '';
  text('display-month', '');
  history.replaceState(null, '', location.pathname);
}

if (access.local) {
  readAddress(window, []);
  mountSignIn(access, followAddress, leaveAccount);
} else followAddress();
setInterval(() => {
  if (!document.hidden && !buttonById('refresh').disabled) refresh();
}, 30000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refresh();
});

byId('fullscreen').hidden = !document.fullscreenEnabled;
function restoreSync() {
  if (fullscreenNotice) setSync(fullscreenNotice.state, fullscreenNotice.message);
}

byId('fullscreen').onclick = async () => {
  const exiting = Boolean(document.fullscreenElement);
  try {
    if (exiting) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // A refused display request must not unlock an in-flight data refresh.
    restoreSync();
    const sync = byId('sync');
    fullscreenNotice = { state: sync.dataset.state, message: sync.textContent, timer: setTimeout(restoreSync, 4000) };
    sync.dataset.state = 'error';
    sync.textContent = exiting ? '浏览器未允许退出全屏' : '浏览器未允许全屏';
  }
};
document.addEventListener('fullscreenchange', () => {
  restoreSync();
  const button = byId('fullscreen');
  button.title = document.fullscreenElement ? '退出全屏' : '全屏';
  button.setAttribute('aria-label', button.title);
  icon(button.querySelector('i'), document.fullscreenElement ? 'shrink' : 'expand');
});

window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || panels.cancel() || !site) return;
  if (region.isOpen()) region.close();
  else if (drawer.isOpen()) drawer.close();
  else if (!document.fullscreenElement) showView();
});

function syncModel() {
  if (!scene) return false;
  scene.setStation(site?.id, site?.trial);
  const result = scene.setDevices(list, selected?.id);
  modelIssue = rosterIssue ? `三维示意暂不可用 · ${rosterIssue}` : result?.issue || '';
  if (modelIssue && !rosterIssue) pendingPose = null;
  sceneState(graphicsIssue);
  return result?.changed;
}

function sceneState(message) {
  graphicsIssue = message;
  const issue = message || modelIssue;
  const trial = !issue && site?.trial === true;
  guide.hidden = !issue && !trial;
  guide.classList.toggle('trial', trial);
  text('scene-hint', issue || (trial ? '试建站 · 虚构三维示意，非现场模型' : ''));
  byId('retry-scene').hidden = !message;
  document.body.classList.toggle('no-scene', Boolean(issue));
  forButtons('view', button => { button.disabled = Boolean(issue); });
  for (const id of ['home', 'closer', 'farther', 'light', 'tags']) buttonById(id).disabled = Boolean(issue);
}

async function initScene() {
  const version = sessionVersion;
  try {
    const { createScene } = await import('./scene.js');
    if (version !== sessionVersion || !access.active()) return;
    scene = createScene(byId('viewport'), byId('labels'), chooseDevice, showView, sceneState);
    syncModel();
    applyCamera();
  } catch (error) {
    if (version !== sessionVersion) return;
    console.error('三维场景初始化失败', error);
    sceneState('三维场景不可用，请检查 WebGL 2 支持');
  }
}
byId('retry-scene').onclick = () => location.reload();
function toggleLight() {
  if (!scene) return;
  const night = scene.toggleLight();
  const button = byId('light');
  icon(button.querySelector('i'), night ? 'sun' : 'moon');
  button.querySelector('span').textContent = night ? '日景' : '夜景';
  button.setAttribute('aria-label', night ? '切换日景' : '切换夜景');
  pressed(button, night);
}
byId('light').onclick = toggleLight;
byId('tags').onclick = () => {
  byId('labels').hidden = !byId('labels').hidden;
  pressed(byId('tags'), !byId('labels').hidden);
  scene?.resize();
};
forButtons('view', button => { button.onclick = () => showView(button.dataset.view); });
byId('closer').onclick = () => scene?.zoom(0.8);
byId('farther').onclick = () => scene?.zoom(1.25);
byId('home').onclick = () => showView();
