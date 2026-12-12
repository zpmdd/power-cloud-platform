import { amount, rate } from './data.js';
import { readOperations } from './operations.js';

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
    ? '发电量与计划分别合计。可比月完成率取有日报且计划大于 0 的月份，用这些月的发电总量除以计划总量。缺报或零计划时可能与年报完成率不同。'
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

export function mountDrawer() {
  const drawer = byId('operations');
  const trigger = /** @type {HTMLButtonElement} */ (byId('open-operations'));
  const closeButton = byId('close-operations');
  const retry = /** @type {HTMLButtonElement} */ (byId('retry-operations'));
  const status = byId('ops-state');
  let site;
  let month;
  let reading;
  let previous;

  function close() {
    reading?.abort();
    drawer.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('show-operations');
    trigger.focus({ preventScroll: true });
  }

  async function load() {
    if (drawer.hidden || !site) return;
    reading?.abort();
    reading = new AbortController();
    const { signal } = reading;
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
    retry.disabled = true;
    status.textContent = '正在更新';
    try {
      const data = await readOperations(site.id, month, signal);
      if (signal.aborted) return;
      let failed = false;
      for (const [id, [name, render]] of Object.entries(sections)) {
        const block = byId('ops-' + id);
        if (data[id]) block.innerHTML = render(data[id], number, year);
        else {
          failed = true;
          block.textContent = name + '读取失败';
        }
        block.classList.toggle('ops-error', !data[id]);
      }
      status.textContent = failed ? '部分指标未更新，请重试' : '虚构数据 · 东八区';
    } catch {
      if (!signal.aborted) status.textContent = '更新失败，请重试';
    } finally {
      if (!signal.aborted) retry.disabled = false;
    }
  }

  trigger.disabled = true;
  trigger.onclick = () => {
    if (!drawer.hidden) return close();
    drawer.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.body.classList.add('show-operations');
    closeButton.focus({ preventScroll: true });
    load();
  };
  retry.onclick = load;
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
    close,
    prepare(station, period) {
      if (site?.id !== station?.id || month !== period) clear();
    },
    update(station, period) {
      if (!station) return clear();
      site = station;
      month = period;
      trigger.disabled = false;
      load();
    }
  };
}
