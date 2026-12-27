import test from 'node:test';
import assert from 'node:assert/strict';
import {
  annualSummary, inspectionSummary, productionSummary, defectSummary, readOperations
} from '../src/operations.js';
import { linkedScope, scopeURL, reconcileDevices } from '../src/data.js';
import { validateState } from '../src/session.js';

const sites = [{ id: 'S1' }, { id: 'S2' }];
const site = 'S1';
const month = '2026-11';

// Fictional fixtures with a later month in the same year and an empty inspection month.
const totals = {
  hasData: true, hasPlan: true, dayCount: 30, planKwh: 150, actualKwh: 120, completionRate: 80
};
const annual = {
  stationId: site, year: '2026', months: [{ month, cumulative: totals }],
  total: { ...totals, dayCount: 61, planKwh: 200, actualKwh: 210, completionRate: 105 }
};
const inspections = {
  stationId: site, summary: { total: 3, byStatus: { archived: 2 } },
  byMonth: [{ month: '2026-12', total: 3, byStatus: { archived: 2 } }]
};
const production = [
  { stationId: site, status: 'archived', startDate: '2026-11-29', endDate: '2026-12-01' },
  { stationId: site, status: 'assigned', startDate: '2026-11-01' },
  { stationId: site, status: 'submitted', startDate: '2026-12-01' }
];
const defects = {
  stationId: site, total: 10, open: 6,
  byStatus: { reported: 1, returned: 2, submitted: 3, archived: 4 }
};

test('深链接允许可见站点和合法月份，清除多余参数并规范 HTML 分隔符', () => {
  const scope = linkedScope('?station=S2&amp;month=2026-12', sites);
  assert.deepEqual(scope, { site: sites[1], month: '2026-12', warning: '' });
  assert.equal(linkedScope('?station=S2&month=2027-01', sites).month, '2027-01');
  const next = scopeURL('https://example.invalid/?v=1&station=S1&amp;month=2026-11#overview', 'S2', '2026-12');
  assert.equal(next.search, '?station=S2&month=2026-12');
  assert.equal(next.hash, '');
});

test('拒绝隐藏站点、未识别或重复参数值，不将无效链接传给接口', () => {
  assert.deepEqual(linkedScope('?station=S2&month=2026-13', sites.slice(0, 1)),
    { site: null, month, warning: '电站和月份' });
  assert.equal(linkedScope('?station=S2&station=S1', sites).warning, '电站');
  assert.equal(linkedScope('?month=2026-12&month=2026-11', sites).warning, '月份');
  assert.deepEqual(linkedScope('', sites), { site: sites[0], month, warning: '' });
});

test('数据更新保留设备，实际删除时才解除选择', () => {
  const old = [{ id: 'S1-D1', name: '虚构设备', status: 'normal', type: '逆变器' }];
  const current = [{ ...old[0], status: 'warning' }];
  assert.equal(reconcileDevices(old, structuredClone(old), old[0].id).changed, false);
  assert.deepEqual(reconcileDevices(old, current, old[0].id),
    { current: current[0], changed: true, selectionLost: false });
  assert.equal(reconcileDevices(old, [], old[0].id).selectionLost, true);
  assert.equal(reconcileDevices(old, [], undefined).selectionLost, false);
});

test('整页刷新只恢复同站同月、合法的镜头和筛选状态', () => {
  const saved = { site, month, view: 'grid', filter: 'warning',
    pose: { eye: [33, 50, 47], target: [1, 4, 0] }, night: true,
    day: '2026-11-02', device: 'S1-D3', cumulative: true, overview: true };
  assert.deepEqual(validateState(saved, site, month, saved.device), saved);
  assert.equal(validateState(saved, site, month), null);
  assert.equal(validateState(saved, site, month, 'S1-D2'), null);
  assert.equal(validateState(saved, 'S2', month, saved.device), null);
  assert.equal(validateState(saved, site, '2026-10', saved.device), null);
  assert.equal(validateState({ ...saved, view: 'missing' }, site, month, saved.device), null);
  assert.equal(validateState({ ...saved, pose: { ...saved.pose, eye: [0, NaN, 5] } }, site, month, saved.device), null);
});

test('截至所选月的年度累计和全年合计分开，保留超过 100% 的完成率', () => {
  const data = annualSummary(annual, site, month);
  assert.deepEqual(data.period, { actual: 120, plan: 150, rate: 80, days: 30 });
  assert.deepEqual(data.year, { actual: 210, plan: 200, rate: 105, days: 61 });
});

test('年度无日报、实报为零和不可比的计划按服务端口径分开', () => {
  const empty = { hasPlan: false, hasData: false, actualKwh: 0, planKwh: 0, completionRate: null, dayCount: 0 };
  const data = annualSummary({ ...annual, months: [{ month, cumulative: empty }],
    total: { ...totals, actualKwh: 0, planKwh: 0, completionRate: null } }, site, month);
  assert.deepEqual(data.period, { actual: null, plan: null, rate: null, days: 0 });
  assert.deepEqual(data.year, { actual: 0, plan: 0, rate: null, days: 30 });
  assert.equal(annualSummary({ ...annual, total: { ...totals, completionRate: null } }, site, month).year.rate, null);
});

test('累计和全年分别只取正计划且有日报的月份，按对应电量加权并保留所有独立合计', () => {
  const period = { ...totals, planKwh: 100, actualKwh: 75, dayCount: 2, completionRate: 75 };
  const rows = [
    { month: '2026-01', planKwh: 100, actualKwh: 50, dayCount: 1 },
    { month: '2026-02', hasPlan: true, planKwh: 0, actualKwh: 25, dayCount: 1, cumulative: period },
    { month: '2026-03', hasPlan: false, planKwh: 0, actualKwh: 75, dayCount: 1 },
    { month: '2026-04', planKwh: 300, actualKwh: 0, dayCount: 1 },
    { month: '2026-05', planKwh: 200, actualKwh: 0, dayCount: 0 }
  ];
  const total = { ...totals, planKwh: 600, actualKwh: 150, dayCount: 4, completionRate: null };
  const data = annualSummary({ ...annual, months: rows, total }, site, '2026-02');
  assert.deepEqual(data.period, { plan: 100, actual: 75, days: 2, comparable: 1, rate: 50 });
  assert.deepEqual(data.year, { plan: 600, actual: 150, days: 4, comparable: 2, rate: 12.5 });
});

test('年报仅有单边记录、零计划或实报零时与站内一致，无可比月就无完成率', () => {
  for (const [plan, actual, expectedRate] of [[0, null, null], [null, 8, null], [0, 8, null], [32, 0, 0], [32, 1, 3.13]]) {
    const values = {
      planKwh: plan ?? 0, hasPlan: plan != null, actualKwh: actual ?? 0, hasData: actual != null,
      dayCount: actual == null ? 0 : 1, completionRate: null
    };
    const data = annualSummary({
      ...annual, months: [{ month, ...values, cumulative: values }], total: values
    }, site, month);
    assert.deepEqual([data.year.plan, data.year.actual, data.year.rate], [plan, actual, expectedRate]);
    assert.equal(data.period.comparable, expectedRate == null ? 0 : 1);
    assert.deepEqual(data.period, data.year);
  }
});

test('年报缺少计划标志的零值保守留空，拒绝跨年、异站、重复或与合计不符的月行', () => {
  const value = { planKwh: 0, actualKwh: 1, dayCount: 1, completionRate: 0 };
  const row = { month, ...value, cumulative: value };
  const summary = months => annualSummary({ ...annual, months, total: value }, site, month);
  assert.deepEqual(summary([row]).period, { plan: null, actual: 1, rate: null, comparable: 0, days: 1 });
  assert.throws(() => summary([row, { ...row, month: '2025-10' }]));
  assert.throws(() => summary([{ ...row, stationId: 'S2' }]));
  assert.throws(() => summary([row, row]));
  assert.throws(() => summary([{ ...row, actualKwh: 2 }]));
});

test('巡检按派单月，生产按计划开始月分别计算月和年，零分母不显示 0%', () => {
  const counts = inspectionSummary(inspections, site, month);
  assert.deepEqual(counts.period, { total: 0, archived: 0, rate: null });
  assert.equal(counts.year.rate.toFixed(2), '66.67');
  assert.equal(inspectionSummary(inspections, site, '2026-12').period.total, 3);
  const plans = productionSummary(production, site, month);
  assert.deepEqual(plans.period, { total: 2, archived: 1, rate: 50 });
  assert.equal(plans.year.total, 3);
  assert.equal(productionSummary(production, site, '2026-12').period.rate, 0);
  assert.equal(productionSummary([], site, month).year.rate, null);
});

test('虚构月报只按有记录的合格结果展示，同月完成和已登记分别计数', () => {
  const values = { completed: 3, recorded: 2, qualified: 1 };
  const stats = { ...defects, monthQualification: { month, ...values } };
  assert.deepEqual(defectSummary(stats, site, month).monthQualification, values);
});

test('缺陷按报缺月统计，未归档三项与总数对账', () => {
  assert.deepEqual(defectSummary(defects, site), { total: 10, open: 6, ...defects.byStatus });
  assert.throws(() => defectSummary({ ...defects, open: 5 }, site));
});

test('旧单空状态单列在未归档内，不计入待消缺，也不采用额外字段的计数', () => {
  const only = { reported: 0, submitted: 0, returned: 0, archived: 0 };
  assert.deepEqual(defectSummary({
    stationId: site, total: 1, open: 1, byStatus: { ...only, '': 1 }
  }, site), { total: 1, open: 1, ...only, unknown: 1 });
  for (const n of [0, 2]) {
    const total = defects.total + n;
    const open = defects.open + n;
    const stats = { ...defects, total, open, unknown: 99, byStatus: { ...defects.byStatus, '': n } };
    assert.deepEqual(defectSummary(stats, site), { total, open, ...defects.byStatus, ...(n ? { unknown: n } : {}) });
  }
});

test('空状态须为明确的非负安全整数，拒绝其他键、缺项、跨站及数量矛盾', () => {
  const byStatus = { ...defects.byStatus, '': 1 };
  const stats = { ...defects, total: 11, open: 7, byStatus };
  const reject = changes => assert.throws(() => defectSummary({ ...stats, ...changes }, site), /运营数据/);
  for (const value of [-1, 0.5, '1', null, false, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    reject({ byStatus: { ...byStatus, '': value } });
    reject({ total: defects.total, open: defects.open, byStatus: { ...byStatus, '': value } });
  }
  for (const key of [' ', 'other', 'unknown', 'open', 'total']) {
    reject({ byStatus: { ...byStatus, [key]: 0 } });
  }
  reject({ stationId: 'S2' });
  reject({ total: 10 });
  reject({ open: 6, total: 10 });
  reject({ byStatus: defects.byStatus });
  reject({ byStatus: { ...byStatus, returned: 1 } });
  reject({ byStatus: { ...byStatus, archived: 3 } });
  reject({ byStatus: { reported: 1, submitted: 5, archived: 4, '': 1 } });
});

test('联合刷新时未知状态不代替空状态，修正后恢复当月统计', async t => {
  const stats = { ...defects, total: 11, open: 7 };
  let status = 'other';
  t.mock.method(globalThis, 'fetch', async url => url.endsWith('/defects/stats?month=' + month)
    ? Response.json({ ...stats, byStatus: { ...stats.byStatus, [status]: 1 } })
    : new Response(null, { status: 503 }));
  const load = () => readOperations(site, month, new AbortController().signal);
  const invalid = await load();
  assert.equal(invalid.defects, null);
  assert.equal(invalid.errors.defects, '数据不一致，请联合刷新');
  status = '';
  const valid = await load();
  assert.equal(valid.errors.defects, undefined);
  assert.deepEqual(valid.defects, { total: 11, open: 7, ...defects.byStatus, unknown: 1 });
});

test('拒绝跨站、跨年和不完整的对应数据', () => {
  assert.throws(() => annualSummary(annual, 'S2', month));
  assert.throws(() => annualSummary(annual, site, '2025-11'));
  assert.throws(() => inspectionSummary(inspections, site, '2025-11'));
  assert.throws(() => inspectionSummary({ ...inspections, byMonth: [] }, site, month));
  assert.throws(() => productionSummary(production, 'S2', month));
  assert.throws(() => productionSummary(production, site, '2025-11'));
  assert.throws(() => defectSummary(defects, 'S2'));
});

test('旧服务缺少统一执行接口时只保留可用归档指标，缺陷只传月', async t => {
  const paths = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-Demo-Role'], 'manager');
    assert.equal(options.method ?? 'GET', 'GET');
    paths.push(url);
    if (url.includes('reports/')) return Response.json(annual);
    if (url.includes('inspections/execution')) return new Response('', { status: 404 });
    if (url.includes('inspections/')) return Response.json(inspections);
    if (url.includes('defects/')) return Response.json(defects);
    return new Response('', { status: 503 });
  });
  const data = await readOperations(site, month, new AbortController().signal);
  assert.deepEqual(paths, [
    '/api/stations/S1/reports/annual?year=2026',
    '/api/stations/S1/inspections/execution?year=2026&startMonth=1&endMonth=12&taskType=all',
    '/api/stations/S1/defects/stats?month=2026-11', '/api/stations/S1/inspections/report?year=2026',
    '/api/stations/S1/production/tasks?year=2026'
  ]);
  assert.equal(data.annual.year.actual, 210);
  assert.equal(data.inspections.year.total, 3);
  assert.equal(data.inspections.legacy, true);
  assert.equal(data.inspections.year.executed, undefined);
  assert.equal(data.production, null);
  assert.equal(data.defects.open, 6);
});

test('已取消的旧站请求无法提交结果', async t => {
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const result = readOperations(site, month, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
});

test('巡检与生产按归档数计算月年归档率，1 / 32 正好 3.125% 时均进位', () => {
  const summary = { total: 32, byStatus: { archived: 1 }, archiveRate: 3.12 };
  const orders = Array.from({ length: 32 }, (_, i) => ({
    stationId: site, startDate: month + '-01', status: i === 0 ? 'archived' : 'assigned'
  }));
  for (const result of [
    inspectionSummary({ stationId: site, summary, byMonth: [{ month, ...summary }] }, site, month),
    productionSummary(orders, site, month)
  ]) {
    assert.equal(result.period.rate, 3.13);
    assert.equal(result.year.rate, 3.13);
  }
});
