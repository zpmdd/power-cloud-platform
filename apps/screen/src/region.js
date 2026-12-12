import { amount, rate } from './data.js';
import { icon } from './icons.js';
import { regionData } from './region-data.js';
import './region.css';

// Decorative contour lines only. No basemap, coordinates or remote tiles.
function relief() {
  const paths = [];
  for (const [cx, cy, radius, stretch] of [[110, 70, 270, .73], [875, 494, 339, .66], [560, 0, 140, 1.14], [34, 562, 216, .88]]) {
    for (let r = 16; r < radius; r += 9) {
      const points = [];
      for (let i = 0; i < 100; i++) {
        const a = i * Math.PI / 50;
        const d = r * (1 + .11 * Math.sin(3 * a + r / 145) + .04 * Math.sin(7 * a));
        points.push(`${(cx + d * Math.cos(a)).toFixed(1)},${(cy + d * Math.sin(a) * stretch).toFixed(1)}`);
      }
      paths.push(`<path d="M${points.join(' ')}Z"/>`);
    }
  }
  return `<svg class="region-terrain" aria-hidden="true" viewBox="0 0 1000 600" preserveAspectRatio="none">
    <g stroke="#7be2c1" stroke-opacity=".14" stroke-width=".7">${paths.join('')}</g>
    <g stroke-opacity=".65" stroke="#266887">
      <path stroke-width="22" d="M-20 415Q80 438 170 390T355 350C460 382 598 226 678 223S800 270 1020 134"/>
      <path stroke-width="7" d="M650 225C660 131 760 70 855 67S958 120 1010 77"/>
    </g>
    <path stroke="#88c7de" stroke-opacity=".32" stroke-width="2" stroke-dasharray="4 7"
      d="M-10 312Q132 322 190 285T410 229Q490 209 542 295C563 333 555 422 681 405S860 313 1030 382"/>
  </svg>`;
}

function card(row, current) {
  const button = document.createElement('button');
  button.className = 'region-marker';
  button.dataset.site = row.id;
  button.disabled = row.denied;
  button.setAttribute('aria-current', String(row.id === current));
  const ready = !row.failed && row.devices && row.actual != null && row.plan != null;
  button.innerHTML = `
    <span class="surface region-card">
      <span class="region-site"><b></b><span class="availability ${ready ? 'available' : ''}"></span></span>
      <span class="region-power">
        <span>装机容量 <strong>${row.capacity ?? '—'}</strong> MW</span>
        <span>月完成率 <strong>${rate(row.completion)}</strong></span>
      </span>
      <span class="region-values">
        <span>月发电量 · kWh<strong>${amount(row.actual)}</strong></span>
        <span>月计划 · kWh<strong>${amount(row.plan)}</strong></span>
      </span>
      <span class="region-state">正常设备 ${amount(row.normal)} / ${amount(row.devices)}
        <span>告警 <b>${amount(row.warnings)}</b></span>
      </span>
      <span class="region-enter">${row.denied ? '暂不可进入' : '进入电站'}<i></i></span>
    </span>
    <span class="region-pin" aria-hidden="true"><i></i></span>`;
  button.querySelector('.region-site b').textContent = row.name;
  button.querySelector('.availability').textContent = row.availability;
  icon(button.querySelector('.region-enter i'), 'right');
  icon(button.querySelector('.region-pin i'), 'solar');
  return button;
}

export function mountRegion(onEnter, onToggle) {
  const main = document.querySelector('main');
  const trigger = document.createElement('button');
  trigger.id = 'open-region';
  trigger.className = 'surface';
  trigger.setAttribute('aria-controls', 'region');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.innerHTML = '<i></i>区域总览';
  icon(trigger.querySelector('i'), 'location');
  document.getElementById('open-operations').before(trigger);

  const section = document.createElement('section');
  section.id = 'region';
  section.hidden = true;
  section.setAttribute('aria-label', '虚构区域总览');
  section.innerHTML = `
    <div class="region-head">
      <div><h2><i></i>区域总览</h2><p>虚构区域示意 · 不代表真实位置</p></div>
      <button class="surface"><i></i>返回单站</button>
    </div>
    <div class="region-map">
      <div class="region-sites"></div>
      <p class="region-message" role="status"></p>
    </div>
    <div class="surface region-summary"></div>
    <p class="region-note">仅汇总可见电站，任一站缺项时该项合计显示「—」。月完成率仅在有日报且计划大于 0 时计算。可用性指数据读取情况。</p>`;
  main.after(section);
  const closeButton = /** @type {HTMLButtonElement} */ (section.querySelector('.region-head button'));
  icon(section.querySelector('h2 i'), 'overview');
  icon(closeButton.querySelector('i'), 'left');
  const map = section.querySelector('.region-map');
  const markers = section.querySelector('.region-sites');
  const summary = section.querySelector('.region-summary');
  const message = /** @type {HTMLElement} */ (section.querySelector('.region-message'));
  let key;
  let version = 0;

  function clear(label) {
    key = null;
    markers.replaceChildren();
    summary.replaceChildren();
    message.textContent = label;
    message.hidden = false;
  }

  function close(notify = true) {
    version++;
    section.hidden = true;
    main.inert = false;
    document.body.classList.remove('regional');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus({ preventScroll: true });
    clear('');
    if (notify) onToggle();
  }

  function open(notify = true) {
    if (!map.querySelector('svg')) map.insertAdjacentHTML('afterbegin', relief());
    clear('正在读取区域数据');
    section.hidden = false;
    main.inert = true;
    document.body.classList.add('regional');
    trigger.setAttribute('aria-expanded', 'true');
    closeButton.focus({ preventScroll: true });
    if (notify) onToggle();
  }

  async function update(sites, month, signal, current, currentRequest) {
    if (section.hidden) return true;
    const request = ++version;
    const scope = JSON.stringify([month, sites.map(site => site.id)]);
    if (key !== scope) clear('正在读取区域数据');
    let totals;
    try {
      totals = await regionData(sites, month, signal, current, currentRequest);
    } catch {
      if (signal.aborted || request !== version) return true;
      clear('区域数据暂不可用，请刷新');
      return false;
    }
    if (signal.aborted || request !== version) return true;
    key = scope;
    const active = document.activeElement?.closest('.region-marker')?.getAttribute('data-site');
    const buttons = totals.rows.map(row => {
      const button = card(row, current);
      button.onclick = () => onEnter(row.id);
      return button;
    });
    message.hidden = true;
    markers.replaceChildren(...buttons);
    buttons.find(button => button.dataset.site === active)?.focus({ preventScroll: true });
    summary.innerHTML = `
      <span>可见电站<strong>${sites.length} <small>座</small></strong></span>
      <span>总装机 · MW<strong>${totals.capacity ?? '—'}</strong></span>
      <span>${month} 发电量 · kWh<strong>${amount(totals.actual)}</strong></span>
      <span>月计划 · kWh<strong>${amount(totals.plan)}</strong></span>
      <span>告警设备<strong>${amount(totals.warnings)}</strong></span>`;
    return totals.rows.every(row => !row.failed);
  }

  trigger.onclick = () => open();
  closeButton.onclick = () => close();
  return { open, close, clear, update, isOpen: () => !section.hidden };
}
