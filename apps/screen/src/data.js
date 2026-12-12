export const DEFAULT_MONTH = '2026-11';
export const integer = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format;
export const isMonth = value => /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value);

export function shiftMonth(month, delta) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + delta);
  const next = date.toISOString().slice(0, 7);
  return isMonth(next) ? next : month;
}

async function read(path, signal) {
  const response = await fetch('/api/stations' + path, {
    headers: { 'X-Demo-Role': 'manager' },
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
  });
  if (!response.ok) throw new Error(`接口返回 ${response.status}`);
  return response.json();
}

export const stations = signal => read('', signal);

function validDevice(device) {
  return typeof device?.id === 'string' && typeof device.name === 'string' &&
    typeof device.type === 'string' && ['normal', 'warning'].includes(device.status);
}

export async function devices(stationId, signal) {
  const list = await read(`/${encodeURIComponent(stationId)}/devices`, signal);
  if (!Array.isArray(list) || !list.every(validDevice) || new Set(list.map(d => d.id)).size !== list.length) {
    throw new Error('设备列表无效');
  }
  return list;
}

export async function deviceInfo(stationId, id, signal) {
  const info = await read(`/${encodeURIComponent(stationId)}/devices/${encodeURIComponent(id)}`, signal);
  if (info.stationId !== stationId || info.id !== id) throw new Error('设备与选择不符');
  return info;
}

export async function energy(stationId, month, signal) {
  const report = await read(`/${encodeURIComponent(stationId)}/energy?month=${month}`, signal);
  if (report.stationId !== stationId || report.month !== month) throw new Error('月报与选择不符');
  return summarize(report);
}

export function summarize({ month, planKwh, actualKwh, days }) {
  if (!isMonth(month) || !Number.isSafeInteger(planKwh) || planKwh < 0) throw new Error('月计划数据无效');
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
  return {
    month, planKwh, actualKwh, days: data, cumulative,
    completion: planKwh > 0 ? actualKwh / planKwh * 100 : null,
    average: data.length ? actualKwh / data.length : null
  };
}
