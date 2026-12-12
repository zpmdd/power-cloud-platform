import assert from 'node:assert/strict';
import test from 'node:test';
import { benefitSource, estimate, validateFactor } from '../src/benefits.js';
import { summarize } from '../src/data.js';
import { annualSummary } from '../src/operations.js';

const site = 'S1';
const period = '2026-11';
const factor = {
  value: '0.125', unit: 'kg CO₂e/kWh', version: '虚构-甲', start: '2026-10', end: '2026-12', partial: false
};

function fixture(changes = {}, selected = period) {
  const year = selected.slice(0, 4);
  const values = (dayCount, actualKwh) => ({
    dayCount, actualKwh, hasData: dayCount > 0, hasPlan: false, planKwh: 0
  });
  let total = values(0, 0);
  const sample = { 10: [31, 64], 11: [30, 100], 12: [31, 8], ...changes };
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = year + '-' + String(index + 1).padStart(2, '0');
    const [days, kwh] = sample[index + 1] ?? [0, 0];
    total = values(total.dayCount + days, total.actualKwh + kwh);
    return { month, ...values(days, kwh), cumulative: total };
  });
  const annual = annualSummary({ stationId: site, year, total, months }, site, selected);
  const days = Array.from({ length: annual.current.dayCount }, (_, index) => ({
    date: selected + '-' + String(index + 1).padStart(2, '0'),
    kwh: index === 0 ? annual.current.actualKwh : 0, version: 1
  }));
  const monthly = summarize({ stationId: site, ...annual.current, days });
  return { annual, monthly, source: benefitSource(site, selected, monthly, annual) };
}

test('无计划也可试算，选年含后续已报月份，未确认缺报时只出完整的当月结果', () => {
  const { annual, source } = fixture();
  assert.equal(annual.period.actual, 164);
  assert.equal(source.selectedYear.actual, 172);
  assert.equal(source.selectedYear.days, 92);
  assert.equal(source.selectedYear.expected, 365);
  assert.deepEqual(source.selectedYear.reported.map(row => row.month), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(estimate(source.current, factor), {
    formula: '100 kWh × 0.125 kg CO₂e/kWh', result: '12.5 kg CO₂e'
  });
  assert.match(estimate(source.selectedYear, factor).issue, /报送不全/);
  assert.equal(estimate(source.selectedYear, { ...factor, partial: true }).result, '21.5 kg CO₂e');
});

test('版本、系数、单位和有效月份缺失或格式异常均不计算', () => {
  const { current } = fixture().source;
  assert.equal(validateFactor(factor), '');
  for (const change of [
    ...['', '0', '0.000', '-1', '1e3', '1,000', 'NaN', 'Infinity', '0.123456789', '1000000000', null].map(value => ({ value })),
    { unit: '' }, { unit: 'kg' }, { version: '   ' }, { version: 'a'.repeat(33) }, { version: '<虚构>' },
    { start: '2026-13' }, { end: '' }, { start: '2027-01' }
  ]) {
    const answer = estimate(current, { ...factor, ...change });
    assert.ok(answer.issue);
    assert.equal(answer.result, undefined);
  }
});

test('统一输出千克，单位等价时结果相同，小额结果和大数均保留十进制精度', () => {
  const { current } = fixture().source;
  for (const unit of ['g CO₂e/kWh', 'kg CO₂e/MWh']) {
    const result = estimate(current, { ...factor, unit, value: '125' });
    assert.equal(result.result, '12.5 kg CO₂e');
    assert.match(result.formula, /÷ 1,000/);
  }
  const tiny = fixture({ 11: [30, 1] }).source.current;
  assert.equal(estimate(tiny, { ...factor, unit: 'g CO₂e/kWh', value: '0.00000001' }).result, '0.00000000001 kg CO₂e');
  const large = fixture({ 11: [30, 1000000001] }).source.current;
  assert.equal(estimate(large, { ...factor, value: '100000000.12345678' }).result, '100,000,000,223,456,780.12345678 kg CO₂e');
});

test('适用时段包含首尾月，不能自动截取部分来源或忽略已报零电量月份', () => {
  const { current, selectedYear } = fixture({ 12: [31, 0] }).source;
  const selectedOnly = { ...factor, start: period, end: period, partial: true };
  assert.equal(estimate(current, selectedOnly).result, '12.5 kg CO₂e');
  assert.match(estimate(selectedYear, selectedOnly).issue, /2026-10、2026-12/);
  assert.match(estimate(current, { ...factor, start: '2026-12' }).issue, /未覆盖 2026-11/);
  assert.equal(estimate(selectedYear, { ...factor, partial: true }).result, '20.5 kg CO₂e');
});

test('零日报、实报零和部分天数独立处理，明确确认后只按已报数据试算', () => {
  const allow = { ...factor, partial: true };
  const empty = fixture({ 10: [0, 0], 11: [0, 0], 12: [0, 0] }).source;
  for (const source of [empty.current, empty.selectedYear]) assert.match(estimate(source, allow).issue, /未报/);
  assert.equal(estimate(fixture({ 11: [30, 0] }).source.current, factor).result, '0 kg CO₂e');
  const short = fixture({ 11: [1, 23] }).source.current;
  assert.match(estimate(short, factor).issue, /报送不全/);
  assert.equal(estimate(short, allow).result, '2.875 kg CO₂e');
  const january = fixture({}, '2026-01').source;
  assert.match(estimate(january.current, allow).issue, /未报/);
  assert.equal(estimate(january.selectedYear, allow).result, '21.5 kg CO₂e');
});

test('完整闰年有 366 天，不需要部分数据确认，错年系数不可复用', () => {
  const months = Object.fromEntries(Array.from({ length: 12 }, (_, i) =>
    [i + 1, [new Date(Date.UTC(2028, i + 1, 0)).getUTCDate(), 8]]));
  const { current, selectedYear } = fixture(months, '2028-02').source;
  assert.equal(current.expected, 29);
  assert.equal(selectedYear.days, 366);
  assert.equal(selectedYear.expected, 366);
  assert.match(estimate(selectedYear, factor).issue, /未覆盖/);
  assert.equal(estimate(selectedYear, { ...factor, start: '2028-01', end: '2028-12' }).result, '12 kg CO₂e');
});

test('跨站、跨月、等待更新、月报修订和年报冲突时不复用旧结果', () => {
  const { monthly, annual } = fixture();
  assert.equal(benefitSource('S2', period, monthly, annual), null);
  assert.equal(benefitSource(site, '2026-12', monthly, annual), null);
  assert.equal(benefitSource(site, period, monthly, null), null);
  assert.equal(benefitSource(site, period, null, annual), null);
  assert.equal(benefitSource(site, period, monthly, { ...annual, stationId: 'S2' }), null);
  assert.equal(benefitSource(site, period, { ...monthly, actualKwh: 99 }, annual), null);
  const revised = fixture({ 11: [30, 99] }).source;
  assert.equal(estimate(revised.current, factor).result, '12.375 kg CO₂e');
});

test('年报缺少月行、报送标志、天数越界或明细与合计不一致时拦截年度值', () => {
  const { monthly, annual } = fixture();
  for (const change of [
    { months: undefined }, { months: annual.months.slice(1) },
    { current: { ...annual.current, dayCount: undefined } },
    { year: { ...annual.year, actual: 10 } },
    ...[{ dayCount: 33 }, { hasData: true }, { hasData: undefined }, { month: '2026-03' }, { actualKwh: 1 }].map(fields => ({
      months: [{ ...annual.months[0], ...fields }, ...annual.months.slice(1)]
    }))
  ]) {
    const source = benefitSource(site, period, monthly, { ...annual, ...change });
    assert.ok(estimate(source.selectedYear, { ...factor, partial: true }).issue);
    assert.equal(estimate(source.current, factor).result, '12.5 kg CO₂e');
  }
});
