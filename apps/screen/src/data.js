export const DEFAULT_MONTH = '2026-11';
export const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format;
export const amount = value => value == null ? '—' : integer(value);
export const rate = value => value == null ? '—' : value.toFixed(2) + '%';
export const isMonth = value => /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value);

export function shiftMonth(month, delta) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  const next = date.toISOString().slice(0, 7);
  return isMonth(next) ? next : month;
}

export async function read(path, signal) {
  const response = await fetch('/api/stations' + path, {
    headers: { 'X-Demo-Role': 'manager' },
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
  });
  if (!response.ok) throw Object.assign(new Error(`接口返回 ${response.status}`), { status: response.status });
  return response.json();
}

export async function stations(signal) {
  const list = await read('', signal);
  if (!Array.isArray(list) || !list.every(item => typeof item?.id === 'string' && item.id &&
    typeof item.name === 'string' && (item.capacityMW == null || (Number.isFinite(item.capacityMW) && item.capacityMW >= 0))) ||
    new Set(list.map(item => item.id)).size !== list.length) throw new Error('站点清单无效');
  return list;
}

function validDevice(device) {
  return typeof device?.id === 'string' && typeof device.name === 'string' &&
    typeof device.type === 'string' && device.type.trim() !== '' && ['normal', 'warning'].includes(device.status);
}

export class InvalidDeviceList extends Error {
  constructor() { super('设备列表无效'); }
}

export async function devices(stationId, signal) {
  const list = await read(`/${encodeURIComponent(stationId)}/devices`, signal);
  if (!Array.isArray(list) || !list.every(item => validDevice(item) &&
      (item.stationId == null || item.stationId === stationId) && inStation(stationId, item.id)) ||
      new Set(list.map(d => d.id)).size !== list.length) {
    throw new InvalidDeviceList();
  }
  return list;
}

// Count the same validated station list used for the rows, including devices without a 3D slot.
export function deviceSummary(list) {
  const types = new Map();
  let warnings = 0;
  for (const { type, status } of list) {
    const group = types.get(type) ?? { total: 0, warnings: 0 };
    group.total++;
    if (status === 'warning') {
      warnings++;
      group.warnings++;
    }
    types.set(type, group);
  }
  return { total: list.length, warnings, types };
}

export function deviceTypeCounts(list) {
  return new Map(Array.from(deviceSummary(list).types, ([type, group]) => [type, group.total]));
}

export function deviceMatches(device, status, type) {
  return (type == null || device.type === type) && (status === 'all' || device.status === status);
}

export class DeviceMismatch extends Error {
  constructor() { super('设备与选择不符'); }
}

export async function deviceInfo(stationId, id, signal) {
  if (!inStation(stationId, id)) throw new DeviceMismatch();
  const info = await read(`/${encodeURIComponent(stationId)}/devices/${encodeURIComponent(id)}`, signal);
  if (info?.stationId !== stationId || info.id !== id) throw new DeviceMismatch();
  return info;
}

export async function energy(stationId, month, signal) {
  const report = await read(`/${encodeURIComponent(stationId)}/energy?month=${month}`, signal);
  if (report.stationId !== stationId || report.month !== month) throw new Error('月报与选择不符');
  return summarize(report);
}

// Work in hundredths of a percent. Round a half up before converting to Number.
export function percentage(amount, base) {
  if (!base) return null;
  const divisor = BigInt(base);
  const scaled = BigInt(amount) * 10000n;
  const halfUp = scaled % divisor * 2n >= divisor ? 1n : 0n;
  return Number(scaled / divisor + halfUp) / 100;
}

// Old responses use 0 for both a missing plan and an explicit zero target.
// Only a positive amount proves a plan exists when the flag is absent.
export function generationAmounts({ planKwh, hasPlan = planKwh > 0, actualKwh, hasData }) {
  if (typeof hasPlan !== 'boolean' || !Number.isSafeInteger(planKwh) || planKwh < 0) {
    throw new Error('月计划数据无效');
  }
  return { plan: hasPlan ? planKwh : null, actual: hasData ? actualKwh : null };
}

export function summarize({ stationId, month, planKwh, hasPlan, actualKwh, days }) {
  if (!isMonth(month)) throw new Error('月份无效');
  const [year, number] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const data = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let total = 0;
  const cumulative = data.map(({ date, kwh, version }, index) => {
    const day = Number(date.slice(8));
    if (!date.startsWith(month + '-') || !/^\d{2}$/.test(date.slice(8)) || day < 1 || day > lastDay ||
        data[index - 1]?.date === date || !Number.isSafeInteger(version) || version < 1 ||
        !Number.isSafeInteger(kwh) || kwh < 0) throw new Error('日报数据无效');
    total += kwh;
    return total;
  });
  if (total !== actualKwh) throw new Error('日报合计与月报不一致');
  const hasData = data.length > 0;
  const { plan, actual } = generationAmounts({ planKwh, hasPlan, actualKwh, hasData });
  return {
    stationId, month, planKwh, actualKwh, hasPlan: plan != null, hasData, days: data, cumulative,
    planKnown: hasPlan !== undefined || planKwh > 0,
    plan, actual,
    completion: actual != null && plan > 0 ? percentage(actual, plan) : null,
    average: hasData ? actualKwh / data.length : null
  };
}

function inStation(stationId, id) {
  return typeof id === 'string' && id.startsWith(stationId + '-') &&
    id.length > stationId.length + 1 && !/\s/.test(id);
}

// A link copied as literal HTML may contain "&amp;month=" instead of "&month=".
/**
 * @template {{ id: string }} T
 * @param {string} search
 * @param {T[]} sites
 * @returns {{site?: T | null, month: string, warning: string, device?: string, deviceWarning?: string}}
 */
export function linkedScope(search, sites) {
  const params = new URLSearchParams(search.replaceAll('&amp;', '&'));
  const ids = params.getAll('station');
  const months = params.getAll('month');
  const requested = ids.length === 1 && ids[0].trim() && sites.find(site => site.id === ids[0]);
  const validMonth = months.length === 1 && isMonth(months[0]);
  const devices = params.getAll('device');
  const scope = {
    // Only a plain landing page may default to the first visible station.
    site: ids.length || devices.length ? requested || null : sites[0],
    month: validMonth ? months[0] : DEFAULT_MONTH,
    warning: [
      ids.length && !requested ? '电站' : '',
      months.length && !validMonth ? '月份' : ''
    ].filter(Boolean).join('和')
  };
  if (!devices.length) return scope;
  // Never infer the station from the device or bind it to a fallback station.
  if (!requested) return { ...scope, deviceWarning: '设备链接缺少有效的电站，请手动选择电站' };
  if (months.length && !validMonth) return { ...scope, deviceWarning: '链接月份无效，已使用默认月份，未定位设备' };
  if (devices.length !== 1 || !devices[0] || /\s/.test(devices[0])) {
    return { ...scope, deviceWarning: '链接中的设备编号无效，请从本站设备中选择' };
  }
  if (!inStation(requested.id, devices[0])) {
    return { ...scope, deviceWarning: '设备编号与所选电站不匹配，未定位设备' };
  }
  // This ID remains a candidate until the current station's device list arrives.
  return { ...scope, device: devices[0] };
}

export function scopeURL(href, stationId, month, deviceId = null) {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('station', stationId);
  url.searchParams.set('month', month);
  if (inStation(stationId, deviceId)) url.searchParams.set('device', deviceId);
  return url;
}

// Keep the user's selection tied to the device ID across polling and reordering.
export function reconcileDevices(previous, items, selectedId) {
  const next = items ?? [];
  const current = next.find(item => item.id === selectedId);
  const changed = next.length !== previous.length || next.some((item, i) =>
    ['id', 'stationId', 'name', 'type', 'status'].some(key => item[key] !== previous[i][key])
  );
  return { current, changed, selectionLost: Boolean(selectedId && !current) };
}
