import '@fontsource/barlow-semi-condensed/latin-600.css';
import { DEFAULT_MONTH, integer, isMonth, shiftMonth, stations, devices, deviceInfo, energy } from './data.js';
import { mountChart } from './charts.js';
import { icon } from './icons.js';

const byId = id => document.getElementById(id);
const text = (id, value) => { byId(id).textContent = value; };
const pressed = (button, value) => button.setAttribute('aria-pressed', String(value));
const forButtons = (attr, fn) => document.querySelectorAll(`button[data-${attr}]`).forEach(fn);
const statusLabel = status => status === 'warning' ? '告警' : '正常';
const syncedAt = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
document.querySelectorAll('[data-icon]').forEach(el => icon(el, el.dataset.icon));

const station = byId('station');
const month = byId('month');
const chart = mountChart(byId('chart'), selectDay);
let site;
let scene;
let report;
let activeDay = -1;
let cumulative = false;
let list = [];
let selected;
let filter = 'all';
let reading;
let detailRequest;

function selectDay(index) {
  const days = report?.days;
  activeDay = days?.[index] ? index : -1;
  const day = days?.[activeDay];
  const value = cumulative ? report?.cumulative[index] : day?.kwh;
  text('day-date', day?.date.slice(5).replace('-', '/') ?? '—');
  text('day-value', day ? integer(value) : '—');
  text('version', day ? (cumulative ? '累计' : `v${day.version}`) : '');
  byId('prev-day').disabled = activeDay < 1;
  byId('next-day').disabled = !day || activeDay === days.length - 1;
  chart(report, cumulative, activeDay);
}

function renderReport(next, message = '本月暂无日报') {
  const date = report?.days[activeDay]?.date;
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
  for (const row of byId('devices').children) {
    row.hidden = filter !== 'all' && filter !== row.dataset.status;
    if (!row.hidden) visible++;
  }
  if (list.length) {
    byId('assets-state').hidden = visible > 0;
    text('assets-state', '没有匹配的设备');
  }
}

function displaySelection() {
  for (const row of byId('devices').children) {
    const active = selected?.id === row.dataset.id;
    pressed(row, active);
    if (active) row.scrollIntoView({ block: 'nearest' });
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

async function chooseDevice(id) {
  const device = list.find(item => item.id === id);
  if (!device) return;
  detailRequest?.abort();
  detailRequest = new AbortController();
  const { signal } = detailRequest;
  selected = device;
  if (filter !== 'all' && filter !== device.status) setFilter('all');
  displaySelection();
  byId('retry-detail').hidden = true;
  text('selected-model', '读取中');
  forButtons('view', button => pressed(button, false));
  scene?.focus(device.id);
  if (matchMedia('(max-width: 920px)').matches) window.scrollTo({ top: 0 });
  try {
    const info = await deviceInfo(site.id, device.id, signal);
    if (!signal.aborted) text('selected-model', info.model);
  } catch {
    if (signal.aborted) return;
    text('selected-model', '读取失败');
    byId('retry-detail').hidden = false;
  }
}

function showView(view = 'all') {
  detailRequest?.abort();
  selected = null;
  displaySelection();
  forButtons('view', button => pressed(button, button.dataset.view === view));
  scene?.view(view);
}

function renderDevices(items, message = '本站暂无设备') {
  const container = byId('devices');
  if (items && JSON.stringify(items) === JSON.stringify(list) && list.length) return;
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
  scene?.setDevices(list);
  setFilter(filter);
  if (selected && list.some(item => item.id === selected.id)) chooseDevice(selected.id);
  else showView();
}

forButtons('filter', button => { button.onclick = () => setFilter(button.dataset.filter); });
byId('retry-detail').onclick = () => chooseDevice(selected.id);
byId('close').onclick = () => showView();

function setSync(state, message) {
  byId('sync').dataset.state = state;
  text('sync', message);
  byId('refresh').disabled = state === 'busy';
}

async function refresh() {
  reading?.abort();
  reading = new AbortController();
  const { signal } = reading;
  setSync('busy', '读取中');
  if (!site) {
    renderReport(null, '读取月报中');
    renderDevices(null, '读取设备中');
    try {
      const sites = await stations(signal);
      if (signal.aborted) return;
      if (!sites.length) throw new Error('没有可见电站');
      site = sites[0];
      station.replaceChildren(...sites.map(s => new Option(s.name, s.id)));
      station.disabled = false;
      station.onchange = () => {
        site = sites.find(s => s.id === station.value);
        setFilter('all');
        renderDevices(null, '读取设备中');
        refresh();
      };
    } catch {
      if (signal.aborted) return;
      station.replaceChildren(new Option('电站读取失败', ''));
      renderReport(null, '请检查本地接口并刷新');
      renderDevices(null, '请检查本地接口并刷新');
      setSync('error', '连接失败');
      return;
    }
  }
  text('capacity', site.capacityMW);
  if (report?.month !== month.value || !list.length) renderReport(null, '读取月报中');
  const [monthly, assets] = await Promise.allSettled([
    energy(site.id, month.value, signal), devices(site.id, signal)
  ]);
  if (signal.aborted) return;
  const ok = monthly.status === 'fulfilled' && assets.status === 'fulfilled';
  if (monthly.status === 'fulfilled') renderReport(monthly.value);
  else renderReport(null, '月报读取失败，请刷新');
  if (assets.status === 'fulfilled') renderDevices(assets.value);
  else renderDevices(null, '设备读取失败，请刷新');
  setSync(ok ? 'ready' : 'error', ok ? `${syncedAt.format(new Date())} 已同步` : '同步失败');
}

function setMonth(value) {
  if (isMonth(value)) {
    month.value = value;
    text('display-month', value.replace('-', ' 年 ') + ' 月');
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
setMonth(DEFAULT_MONTH);
setInterval(() => {
  if (!document.hidden && !byId('refresh').disabled) refresh();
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
  if (event.key === 'Escape' && !document.fullscreenElement) showView();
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
    scene.setDevices(list);
    if (selected) scene.focus(selected.id);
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
