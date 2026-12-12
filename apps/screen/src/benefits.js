import { integer, isMonth } from './data.js';
import { monthAlignment } from './operations.js';

// Only unit conversions are built in. The user supplies the entire fictional factor.
const units = new Map([
  ['kg CO₂e/kWh', { places: 0, conversion: '' }],
  ['g CO₂e/kWh', { places: 3, conversion: ' ÷ 1,000 g/kg' }],
  ['kg CO₂e/MWh', { places: 3, conversion: ' ÷ 1,000 kWh/MWh' }]
]);

export const factorUnits = [...units.keys()];
const validAmount = value => Number.isSafeInteger(value) && value >= 0;
const calendarDays = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();

function period(label, rows) {
  const reported = rows.filter(row => row.dayCount > 0);
  const days = rows.reduce((n, row) => n + row.dayCount, 0);
  const expected = rows.reduce((n, row) => n + calendarDays(row.month), 0);
  const actual = days ? reported.reduce((n, row) => n + row.actualKwh, 0) : null;
  return { label, days, expected, actual, reported };
}

// An explicit zero-day row means unreported. A missing row means unknown coverage.
function yearSource(year, annual) {
  const label = year + ' 年';
  if (annual.months?.length !== 12) return { label, issue: '年报缺少完整的逐月明细' };
  const rows = [...annual.months].sort((a, b) => a.month.localeCompare(b.month));
  if (rows.some(({ month, dayCount, actualKwh, hasData }, i) =>
    month !== year + '-' + String(i + 1).padStart(2, '0') ||
    !validAmount(dayCount) || dayCount > calendarDays(month) || hasData !== (dayCount > 0) ||
    !validAmount(actualKwh) || (!hasData && actualKwh !== 0))) {
    return { label, issue: '逐月报送记录不完整或有误' };
  }
  const source = period(label, rows);
  if (source.days !== annual.year.days || source.actual !== annual.year.actual ||
      (source.actual != null && !validAmount(source.actual))) {
    return { label, issue: '逐月数据与年报合计不一致' };
  }
  return source;
}

export function benefitSource(stationId, month, monthly, annual) {
  if (!isMonth(month) || !monthly || !annual || monthly.stationId !== stationId ||
      monthly.month !== month || !validAmount(monthly.actualKwh) ||
      monthly.days.length > calendarDays(month) || monthly.hasData !== (monthly.days.length > 0) ||
      (!monthly.hasData && monthly.actualKwh !== 0)) return null;
  const alignment = monthAlignment(annual, monthly);
  if (alignment !== 'match' && alignment !== 'legacy') return null;
  const year = month.slice(0, 4);
  const current = period(month, [{ month, dayCount: monthly.days.length, actualKwh: monthly.actualKwh }]);
  const selectedYear = alignment === 'match' ? yearSource(year, annual)
    : { label: year + ' 年', issue: '旧年报缺少核对字段，仅可按当月日报试算' };
  return { stationId, current, selectedYear };
}

export function validateFactor({ value, unit, version, start, end }) {
  if (typeof value !== 'string' || !/^\d{1,9}(?:\.\d{1,8})?$/.test(value) || !/[1-9]/.test(value)) {
    return '请输入正数系数，整数最多 9 位，小数最多 8 位';
  }
  if (!units.has(unit)) return '请选择系数单位';
  if (typeof version !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,31}$/u.test(version.trim())) {
    return '填写版本标识，以文字或数字开头，最多 32 个字符';
  }
  if (!isMonth(start) || !isMonth(end) || start > end) return '请选择有效起止月份，结束月不能早于开始月';
  return '';
}

// Multiply as scaled integers so a small positive estimate can never round down to zero.
function multiply(actual, value, conversion) {
  const [whole, fraction = ''] = value.split('.');
  const product = BigInt(actual) * BigInt(whole + fraction);
  const places = fraction.length + conversion.places;
  const base = 10n ** BigInt(places);
  const tail = String(product % base).padStart(places, '0').replace(/0+$/, '');
  return integer(product / base) + (tail ? '.' + tail : '');
}

export function estimate(source, factor) {
  const error = validateFactor(factor);
  if (error) return { issue: error };
  if (source.issue) return { issue: source.issue };
  if (source.actual == null) return { issue: '未报发电量，无法试算' };
  const { start, end, partial, value, unit } = factor;
  const outside = source.reported.filter(row => row.month < start || row.month > end);
  if (outside.length) return { issue: `系数未覆盖 ${outside.map(row => row.month).join('、')}` };
  if (source.days < source.expected && !partial) return { issue: '报送不全，请先确认仅按已报数据试算' };
  const conversion = units.get(unit);
  const result = multiply(source.actual, value, conversion);
  const formula = `${integer(source.actual)} kWh × ${value} ${unit}${conversion.conversion}`;
  return { formula, result: result + ' kg CO₂e' };
}
