import { devices, energy, isMonth } from './data.js';

export function accessDenied(error) {
  return error?.status === 401 || error?.status === 403;
}

export async function readStation(stationId, month, signal) {
  if (!isMonth(month)) throw new Error('月份无效');
  const [monthly, assets] = await Promise.allSettled([
    energy(stationId, month, signal), devices(stationId, signal)
  ]);
  const errors = [monthly, assets].flatMap(result => result.status === 'rejected' ? [result.reason] : []);
  const denied = errors.some(accessDenied);
  const conflict = errors.some(error => error?.status === 409);
  return { stationId, month, monthly, assets, denied, conflict };
}

export function markerFor(site, month, result) {
  if (site.id !== result.stationId || result.month !== month) throw new Error('区域数据与站月不符');
  const { monthly, assets, denied, conflict } = result;
  const report = denied ? null : monthly.value;
  const list = denied ? null : assets.value;
  const readings = report?.hasData;
  const warnings = list?.filter(item => item.status === 'warning').length;
  let availability = '数据可用';
  if (denied) availability = '无访问权限';
  else if (conflict) availability = '版本冲突，请刷新';
  else if (!report && !list) availability = '数据不可用';
  else if (!report) availability = '月报读取失败';
  else if (!list) availability = '设备读取失败';
  else if (!readings && !list.length) availability = '暂无日报和设备';
  else if (!readings) availability = report.hasPlan ? '暂无日报' : '暂无月报';
  else if (!list.length) availability = '暂无设备';
  else if (!report.hasPlan) availability = '暂无计划';
  return {
    id: site.id, name: site.name, capacity: denied ? null : site.capacityMW ?? null,
    actual: report?.actual ?? null, plan: report?.plan ?? null, completion: report?.completion ?? null,
    devices: list?.length ?? null, warnings: warnings ?? null,
    normal: list ? list.length - warnings : null,
    availability, denied, failed: !report || !list
  };
}

export async function regionData(sites, month, signal, selectedId, selectedRequest) {
  // Reuse the open station's in-flight request so both views show the same revision.
  const rows = await Promise.all(sites.map(async site => {
    const result = selectedRequest && site.id === selectedId
      ? await selectedRequest
      : await readStation(site.id, month, signal);
    return markerFor(site, month, result);
  }));
  signal.throwIfAborted();
  const sum = key => rows.length && rows.every(row => row[key] != null)
    ? rows.reduce((total, row) => total + row[key], 0)
    : null;
  return {
    rows, capacity: sum('capacity'), actual: sum('actual'),
    plan: sum('plan'), warnings: sum('warnings')
  };
}
