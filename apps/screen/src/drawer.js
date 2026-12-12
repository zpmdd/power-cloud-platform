import { amount, rate } from './data.js';
import { monthAlignment, readOperations } from './operations.js';

const byId = id => document.getElementById(id);

function comparison(title, period, year, data, rows) {
  const header = `<tr><th scope="col">${title}</th><th scope="col">${period}</th><th scope="col">${year} 全年</th></tr>`;
  const body = rows.map(([name, format]) => `<tr><th scope="row">${name}</th>
    <td>${format(data.period)}</td><td>${format(data.year)}</td></tr>`).join('');
  return `<table><thead>${header}</thead><tbody>${body}</tbody></table>`;
}

function annual(data, month, year) {
  const span = month === 1 ? '1 月累计' : `1–${month} 月累计`;
  const detailed = data.year.comparable != null;
  const table = comparison('发电指标', span, year, data, [
    ['实际发电', item => amount(item.actual)],
    ['计划电量', item => amount(item.plan)],
    [detailed ? '可比月完成率' : '完成率', item => rate(item.rate)],
    ...(detailed ? [['可比月数', item => amount(item.comparable)]] : []),
    ['已报天数', item => amount(item.days)]
  ]);
  const basis = detailed
    ? '发电量与计划分别合计。可比月完成率取有日报且计划大于 0 的月份，用这些月的发电总量除以计划总量。'
    : '未提供各月明细，完成率沿用年报给出的值。';
  return table + `<p class="ops-note">${basis}缺项或不可比显示「—」，实报零显示 0。</p>`;
}

function tasks(label, data, month, year) {
  return comparison(label, month + ' 月', year, data, [
    ['已归档 / 总数', item => `${amount(item.archived)} / ${amount(item.total)}`],
    ['归档率', item => rate(item.rate)]
  ]);
}

function defects(data) {
  const fields = [['报缺总数', 'total'], ['未归档', 'open'], ['已归档', 'archived']];
  return `<div class="defect-numbers">${fields.map(([name, field]) =>
    `<div>${name}<strong>${amount(data[field])}</strong></div>`).join('')}</div>
    <p class="ops-note">未归档含待消缺 ${amount(data.reported)} 项、待审核 ${amount(data.submitted)} 项、已退回 ${amount(data.returned)} 项。</p>`;
}

/** @type {Record<string, [string, (data: object, month: number, year: string) => string]>} */
const sections = {
  annual: ['年度发电', annual],
  inspections: ['巡检任务', (...args) => tasks('巡检任务', ...args)],
  production: ['生产任务', (...args) => tasks('生产任务', ...args)],
  defects: ['缺陷统计', defects]
};

export function mountDrawer(refresh) {
  const drawer = byId('operations');
  const trigger = /** @type {HTMLButtonElement} */ (byId('open-operations'));
  const closeButton = byId('close-operations');
  const retry = /** @type {HTMLButtonElement} */ (byId('retry-operations'));
  const status = byId('ops-state');
  let site;
  let month;
  let reading;
  let previous;
  retry.lastChild.textContent = '联合刷新';
  retry.title = '重新读取月度发电和运营概况';

  function close() {
    reading?.abort();
    previous = null;
    for (const id of Object.keys(sections)) byId('ops-' + id).replaceChildren();
    drawer.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('show-operations');
    trigger.focus({ preventScroll: true });
  }

  function start(station, period, signal) {
    site = station;
    month = period;
    trigger.disabled = false;
    if (drawer.hidden) return null;
    reading?.abort();
    reading = new AbortController();
    const year = month.slice(0, 4);
    const number = Number(month.slice(5));
    const key = site.id + '/' + month;
    if (key !== previous) {
      previous = key;
      byId('ops-period').textContent = `${site.name} · ${year} 年 ${number} 月`;
      byId('defect-period').textContent = `按 ${month} 报缺日统计`;
      for (const id of Object.keys(sections)) byId('ops-' + id).textContent = '读取中';
      drawer.scrollTop = 0;
    }
    busy();
    return readOperations(site.id, month, AbortSignal.any([signal, reading.signal])).catch(() => null);
  }

  function busy() {
    retry.disabled = true;
    status.classList.remove('ops-error');
    status.textContent = '正在更新月报和概况';
  }

  function finish(message) {
    status.textContent = message || '虚构数据 · 东八区';
    status.classList.toggle('ops-error', Boolean(message));
    retry.disabled = false;
    return message;
  }

  function renderOverview(data, monthly) {
    if (drawer.hidden) return '';
    const alignment = monthAlignment(data?.annual, monthly);
    let message = '';
    if (alignment === 'mismatch') message = '月报与年报不一致';
    else if (!monthly) message = '月报未更新，累计待核对';
    else if (alignment === 'legacy') message = '缺少明细，累计未核对';
    let failed = false;
    for (const [id, [name, render]] of Object.entries(sections)) {
      const block = byId('ops-' + id);
      const mismatch = id === 'annual' && (alignment === 'mismatch' || !monthly);
      if (mismatch) block.textContent = message + '，请联合刷新。';
      else if (data?.[id]) {
        block.innerHTML = render(data[id], Number(month.slice(5)), month.slice(0, 4));
        if (id === 'annual' && alignment === 'legacy') {
          block.querySelector('p').prepend('旧报表缺少当月核对字段，累计值仅供参考。');
        }
      } else {
        failed = true;
        block.textContent = name + (data?.errors?.[id] ?? '读取失败');
      }
      block.classList.toggle('ops-error', mismatch || !data?.[id]);
    }
    return finish(message || (failed ? '部分指标未更新，请重试' : ''));
  }

  function open() {
    drawer.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.body.classList.add('show-operations');
    closeButton.focus({ preventScroll: true });
  }
  trigger.disabled = true;
  trigger.onclick = () => {
    if (!drawer.hidden) return close();
    open();
    return refresh();
  };
  retry.onclick = refresh;
  closeButton.onclick = close;
  function clear() {
    reading?.abort();
    previous = site = null;
    trigger.disabled = retry.disabled = true;
    status.textContent = '等待电站清单';
    byId('ops-period').textContent = '';
    byId('defect-period').textContent = '';
    for (const id of Object.keys(sections)) byId('ops-' + id).replaceChildren();
  }
  return {
    isOpen: () => !drawer.hidden,
    open, close, start, clear, finish, renderOverview,
    prepare(station, period) {
      if (site?.id !== station?.id || month !== period) clear();
      if (!drawer.hidden) busy();
    }
  };
}
