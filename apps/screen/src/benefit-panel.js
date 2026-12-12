import { benefitSource, estimate, factorUnits, validateFactor } from './benefits.js';

function line(parent, tag, value, className = '') {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  parent.append(node);
  return node;
}

function coverage(source) {
  if (source.issue) return source.label + ' · ' + source.issue;
  return `${source.label} 已报 ${source.days}/${source.expected} 天`;
}

function renderResult(parent, source, factor) {
  const block = document.createElement('div');
  const { issue, formula, result } = estimate(source, factor);
  const partial = source.days > 0 && source.days < source.expected;
  line(block, 'b', source.issue ? source.label : coverage(source) + (partial ? ' · 仅已报部分' : ''));
  if (source.reported?.length) {
    const months = source.reported.map(row => row.month).join('、');
    line(block, 'p', '来源月份 ' + months, 'ops-note');
  }
  if (issue) line(block, 'p', '— ' + issue, 'ops-error');
  else {
    line(block, 'p', formula + ' =');
    line(block, 'strong', result);
  }
  parent.append(block);
}

export function mountBenefitPanel() {
  const byId = id => document.getElementById('benefit-' + id);
  const form = byId('form');
  const output = byId('output');
  const sourceLabel = byId('source');
  const run = /** @type {HTMLButtonElement} */ (byId('run'));
  const input = id => /** @type {HTMLInputElement} */ (byId(id));
  const unit = /** @type {HTMLSelectElement} */ (byId('unit'));
  for (const name of factorUnits) unit.append(new Option(name, name));
  let source;
  let signature;
  let applied = false;

  function invalidate() {
    applied = false;
    output.replaceChildren();
  }

  function clear() {
    invalidate();
    for (const field of ['value', 'version', 'start', 'end']) input(field).value = '';
    unit.value = '';
    input('partial').checked = false;
  }

  function calculate() {
    invalidate();
    if (!source) return;
    const factor = {
      value: input('value').value.trim(), unit: unit.value, version: input('version').value.trim(),
      start: input('start').value, end: input('end').value, partial: input('partial').checked
    };
    const error = validateFactor(factor);
    if (error) return line(output, 'p', error, 'ops-error');
    applied = true;
    line(output, 'p', `虚构试算 · ${factor.version} · ${factor.start} 至 ${factor.end}`);
    renderResult(output, source.current, factor);
    renderResult(output, source.selectedYear, factor);
  }

  form.oninput = form.onchange = invalidate;
  form.onsubmit = event => {
    event.preventDefault();
    calculate();
    output.scrollIntoView({ block: 'nearest' });
  };
  byId('clear').onclick = () => {
    clear();
    input('value').focus();
  };

  function suspend(message) {
    source = null;
    run.disabled = true;
    output.replaceChildren();
    sourceLabel.textContent = message;
  }

  return {
    reset() {
      clear();
      signature = null;
      suspend('');
    },
    suspend,
    update(stationId, month, monthly, annual, reason) {
      source = benefitSource(stationId, month, monthly, annual);
      if (!source) {
        invalidate();
        signature = null;
        input('partial').checked = false;
        return suspend(reason || '发电量待核对，请联合刷新');
      }
      const next = JSON.stringify(source);
      if (signature && signature !== next) {
        invalidate();
        input('partial').checked = false;
        line(output, 'p', '发电量或报送范围有变化，请重新试算', 'ops-error');
      }
      signature = next;
      sourceLabel.textContent = [coverage(source.current), coverage(source.selectedYear)].join('。');
      run.disabled = false;
      if (applied) calculate();
    }
  };
}
