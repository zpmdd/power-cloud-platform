import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import type { Metric, Monthly, Reading } from "../src/app/dashboard/metering/metering";
import { PlanVersions } from "../src/app/dashboard/metering/plan-detail";
import {
  type GenerationPlan,
  readGridReconciliation,
  readReconciliation,
  reconcileMonth,
  type TicketReport,
} from "../src/app/dashboard/reports/grid-reconciliation";
import { canExportDays, exportGridDays } from "../src/app/dashboard/reports/grid-reconciliation-export";
import {
  gridExportExpired,
  ReconciliationDetails,
  readingSummary,
} from "../src/app/dashboard/reports/grid-reconciliation-panel";
import { assumeTransfer } from "../src/app/dashboard/reports/grid-reconciliation-trial";
import type { GridReport } from "../src/app/dashboard/reports/grid-report";
import { ApiError } from "../src/lib/api";
import assert from "node:assert/strict";
import test from "node:test";

function sample(stationId = "S1") {
  const month = "2028-02";
  const empty: Metric = { planKwh: null, actualKwh: null, dayCount: 0, deviationKwh: null, completionRate: null };
  const generation: GenerationPlan = {
    stationId,
    month,
    planKwh: 100,
    planVersion: 3,
    missingDates: Array.from({ length: 28 }, (_, i) => `${month}-${String(i + 2).padStart(2, "0")}`),
  };
  const reading: Reading = {
    date: "2028-02-01",
    generationKwh: 81,
    generationVersion: 2,
    exportKwh: 70,
    version: 4,
    limited: true,
    curtailedKwh: 8,
    faultLossKwh: 5,
    importKwh: null,
    auxiliaryKwh: null,
  };
  const row = {
    month,
    calendarDays: 29,
    exportPlanVersion: 2,
    metrics: {
      generation: { planKwh: 100, actualKwh: 81, dayCount: 1, deviationKwh: -19, completionRate: 81 },
      export: { planKwh: 80, actualKwh: 70, dayCount: 1, deviationKwh: -10, completionRate: 87.5 },
      import: empty,
      auxiliary: empty,
    },
    analysis: { limitedDays: 1, flagDays: 1, curtailedKwh: 8, curtailedDays: 1, faultLossKwh: 5, faultLossDays: 1 },
  };
  const meter: Monthly = { stationId, ...structuredClone(row), days: [reading], snapshot: "b".repeat(64) };
  const grid: GridReport = {
    stationId,
    year: "2028",
    months: [row],
    total: structuredClone(row),
    snapshot: "a".repeat(64),
  };
  const defects: TicketReport = {
    stationId,
    stats: { stationId, total: 1 },
    snapshot: "c".repeat(64),
    items: [{ stationId, id: "DEMO-01", reportedAt: "2028-01-31T16:00:00Z", version: 2, lostKwh: 3 }],
  };
  return { stationId, month, grid, meter, generation, defects };
}

test("虚构闰月逐日对照，发电与上网用各自的正计划，工单归东八区报缺日，损失不加回", () => {
  const data = reconcileMonth(sample());
  assert.deepEqual(data.issues, []);
  assert.deepEqual(
    data.plans.map((p) => [p.version, p.planKwh, p.actualKwh, p.completionRate]),
    [
      [3, 100, 81, 81],
      [2, 80, 70, 87.5],
    ],
  );
  assert.equal(data.days.length, 29);
  assert.equal(data.days[28].date, "2028-02-29");
  assert.equal(data.missing, 28);
  const first = data.days[0];
  assert.deepEqual([first.generationVersion, first.meterVersion, first.tickets?.[0].version], [2, 4, 2]);
  assert.deepEqual(
    [data.overlap, data.sharedLoss, first.fault, first.ticketLoss, first.delta, data.lossDelta],
    [1, 1, 5, 3, 2, 2],
  );
  assert.equal(data.days[1].delta, null);
  assert.deepEqual(
    data.checks.map((c) => [c.value, c.delta]),
    [
      [81, 0],
      [70, 0],
      [8, 0],
      [5, 0],
      [1, 0],
    ],
  );
});

test("仅填限电量零的独立日报保留零，缺失发电、标记、损失和未知工单均不能补零", () => {
  const x = sample();
  Object.assign(x.meter.days[0], {
    generationKwh: null,
    generationVersion: null,
    exportKwh: null,
    limited: null,
    curtailedKwh: 0,
    faultLossKwh: null,
  });
  x.defects.items[0].lostKwh = null;
  const data = reconcileMonth(x);
  assert.deepEqual(
    data.checks.map((c) => [c.value, c.count]),
    [
      [null, 0],
      [null, 0],
      [0, 1],
      [null, 0],
      [null, 0],
    ],
  );
  assert.equal(data.ticketLoss, null);
  assert.equal(data.lossDelta, null);
  assert.equal(data.overlap, null);
  assert.equal(data.plans[0].completionRate, null);
  assert.equal(data.plans[0].deviationKwh, null);
  assert.equal(data.days[0].hasMeter, true);
  assert.equal(data.days[1].hasMeter, false);
  assert.equal(data.knownCount, 0);
});

test("零计划与未建计划不同，实绩零可比，损失两边实报零也有可比日", () => {
  const x = sample();
  Object.assign(x.meter.days[0], { generationKwh: 0, exportKwh: 0, limited: false, curtailedKwh: 0, faultLossKwh: 0 });
  x.defects.items[0].lostKwh = 0;
  x.meter.metrics.export.planKwh = 0;
  const data = reconcileMonth(x);
  assert.deepEqual(
    data.plans.map((p) => [p.planKwh, p.actualKwh, p.completionRate, p.deviationKwh]),
    [
      [100, 0, 0, -100],
      [0, 0, null, 0],
    ],
  );
  assert.deepEqual([data.paired, data.lossDelta, data.overlap, data.sharedLoss], [1, 0, 0, 0]);
  x.generation.planKwh = null;
  x.generation.planVersion = 0;
  const absent = reconcileMonth(x).plans[0];
  assert.deepEqual([absent.planKwh, absent.deviationKwh, absent.completionRate], [null, null, null]);
});

test("同日多张单有一笔未知时只列已填合计，不算该日差额，不以无工单补零", () => {
  const x = sample();
  x.defects.items.push({ ...x.defects.items[0], id: "DEMO-02", lostKwh: null });
  x.defects.stats.total++;
  const partial = reconcileMonth(x);
  assert.deepEqual(
    [partial.knownCount, partial.ticketCount, partial.ticketLoss, partial.paired, partial.lossDelta],
    [1, 2, 3, 0, null],
  );
  x.defects.items[1].lostKwh = 4;
  const all = reconcileMonth(x);
  assert.deepEqual([all.ticketLoss, all.lossDelta, all.sharedLoss], [7, -2, 1]);
  x.defects.items = [];
  x.defects.stats.total = 0;
  const none = reconcileMonth(x);
  assert.deepEqual([none.ticketCount, none.ticketLoss, none.lossDelta], [0, null, null]);
});

test("正负日差相抵时仍能定位两天，不把相符、无单或工单未填全的日期算作差额", () => {
  const x = sample();
  for (const [day, fault, loss] of [
    ["07", 0, 0],
    ["08", 5, null],
    ["09", 3, undefined],
    ["29", 2, 4],
  ] as const) {
    const date = `2028-02-${day}`;
    x.meter.days.push({
      ...x.meter.days[0],
      date,
      generationKwh: null,
      generationVersion: null,
      exportKwh: null,
      limited: null,
      curtailedKwh: null,
      faultLossKwh: fault,
    });
    if (loss !== undefined)
      x.defects.items.push({
        ...x.defects.items[0],
        id: `DEMO-${day}`,
        reportedAt: `${date}T00:00:00+08:00`,
        lostKwh: loss,
      });
  }
  x.defects.stats.total = x.defects.items.length;
  for (const report of [x.meter, x.grid.months[0], x.grid.total])
    Object.assign(report.analysis, { faultLossDays: 5, faultLossKwh: 15 });
  const data = reconcileMonth(x);
  assert.deepEqual(data.issues, []);
  assert.deepEqual([data.paired, data.lossDelta], [3, 0]);
  assert.deepEqual(
    data.differences.map((d) => [d.date, d.delta]),
    [
      ["2028-02-01", 2],
      ["2028-02-29", -2],
    ],
  );
  assert.deepEqual(data.higher, { days: 1, kwh: 2 });
  assert.deepEqual(data.lower, { days: 1, kwh: -2 });
  const html = renderToStaticMarkup(createElement(ReconciliationDetails, { data, unit: "万 kWh" }));
  assert.match(html, /日报高于工单 1 天（\+0\.0002 万 kWh）/);
  assert.match(html, /日报低于工单 1 天（-0\.0002 万 kWh）/);
  assert.match(html, /正负差额相抵，请逐日核对/);
  assert.match(html, /只看损失差额（2 天）/);
  assert.match(html, /只看未填损失量（1 天，1 单）/);
});

test("只有完全填报且日差非零才提供差额筛选，重新核对后不留旧提示", () => {
  const x = sample();
  const render = () =>
    renderToStaticMarkup(createElement(ReconciliationDetails, { data: reconcileMonth(x), unit: "kWh" }));
  assert.match(render(), /日报高于工单 1 天（\+2 kWh）/);
  assert.doesNotMatch(render(), /正负差额相抵|日报低于工单/);
  x.defects.items[0].lostKwh = 5;
  assert.doesNotMatch(render(), /只看损失差额|日报高于工单|日报低于工单|正负差额相抵/);
  x.meter.days[0].faultLossKwh = null;
  assert.doesNotMatch(render(), /只看损失差额|日报低于工单/);
});

test("同日复核生成未填损失量的航巡单，保留已填 5 kWh，原日差 3 kWh 转为待核", () => {
  const x = sample();
  x.meter.days[0].faultLossKwh = 8;
  const first = x.defects.items[0];
  x.defects.items.push({ ...first, id: "DEMO-02", lostKwh: 2 });
  x.defects.stats.total++;
  const before = reconcileMonth(x);
  assert.equal(before.days[0].delta, 3);
  assert.equal(before.paired, 1);
  x.defects.items.push({ ...first, id: "DEMO-SURVEY", lostKwh: null });
  x.defects.stats.total++;
  const after = reconcileMonth(x);
  assert.deepEqual([after.knownCount, after.ticketCount, after.ticketLoss], [2, 3, 5]);
  assert.deepEqual([after.paired, after.days[0].delta, after.lossDelta], [0, null, null]);
  assert.ok(after.days[0].notes.includes("工单损失未填全"));
});

test("按日追查未填工单，实报零可比，只有本站有入口时提供定位链接", () => {
  const x = sample();
  const render = (stationId?: string) =>
    renderToStaticMarkup(
      createElement(ReconciliationDetails, {
        data: reconcileMonth(x),
        unit: "kWh",
        trace: stationId ? { stationId, locate: () => assert.fail("静态呈现不应定位工单") } : undefined,
      }),
    );
  x.defects.items[0].lostKwh = 0;
  assert.doesNotMatch(render("S1"), /只看未填损失量/);
  const longId = "DEMO-0123456789abcdef0123456789abcdef";
  x.defects.items.push(
    { ...x.defects.items[0], id: longId, lostKwh: null },
    { ...x.defects.items[0], id: "DEMO-03", lostKwh: null },
  );
  x.defects.stats.total = 3;
  const html = render("S1");
  assert.match(html, /只看未填损失量（1 天，2 单）/);
  assert.equal(html.match(/href="\/dashboard\/defects"/g)?.length, 3);
  assert.ok(html.includes(`定位本站工单 ${longId}`));
  assert.ok(html.includes(`>${longId}</a> · V2 · 未报`));
  const tickets = html.match(/<details><summary[^>]*>[^<]*已填 1\/3 单<\/summary>.*?<\/details>/)?.[0];
  assert.ok(tickets);
  assert.match(tickets, /本表为核对时的版本，工单页显示最新记录/);
  assert.doesNotMatch(html.replace(tickets, ""), /工单页显示最新记录/);
  assert.match(html, /DEMO-03[\s\S]*?未报/);
  for (const inaccessible of [render(), render("S2")]) {
    assert.doesNotMatch(inaccessible, /\/dashboard\/defects|工单页显示最新记录/);
    assert.ok(inaccessible.includes(`>${longId} · V2 · 未报`));
  }
});

test("两站分开核算，拒绝混站、混月、无时区、重复日报与重复工单", () => {
  const y = sample("S2");
  y.meter.days[0].exportKwh = 10;
  assert.equal(reconcileMonth(y).plans[1].completionRate, 12.5);
  assert.equal(reconcileMonth(sample()).plans[1].completionRate, 87.5);
  for (const change of [
    (x: typeof y) => {
      x.meter = y.meter;
    },
    (x: typeof y) => {
      x.grid = y.grid;
    },
    (x: typeof y) => {
      x.generation = y.generation;
    },
    (x: typeof y) => {
      x.defects = y.defects;
    },
    (x: typeof y) => {
      x.defects.items = y.defects.items;
    },
    (x: typeof y) => {
      x.meter.month = "2028-03";
    },
    (x: typeof y) => {
      x.meter.days[0].date = "2028-02-30";
    },
    (x: typeof y) => {
      x.meter.days.push(x.meter.days[0]);
    },
    (x: typeof y) => {
      x.defects.items.push(x.defects.items[0]);
      x.defects.stats.total++;
    },
    (x: typeof y) => {
      x.defects.items[0].reportedAt = "2028-02-29T16:00:00Z";
    },
    (x: typeof y) => {
      x.defects.items[0].reportedAt = "2028-02-01T00:00:00";
    },
    (x: typeof y) => {
      x.meter.days[0].faultLossKwh = -1;
    },
  ]) {
    const x = sample();
    change(x);
    assert.throws(() => reconcileMonth(x), ApiError);
  }
});

test("月报差额和缺失天数单列，旧快照与版本未核", () => {
  const x = sample();
  delete x.grid.snapshot;
  delete x.grid.months[0].analysis.curtailedDays;
  x.meter.days[0].version = null;
  x.grid.months[0].metrics.export.planKwh = 75;
  x.grid.months[0].analysis.faultLossKwh = 7;
  const data = reconcileMonth(x);
  assert.equal(data.checks[2].reportedDays, null);
  assert.equal(data.checks[2].mismatch, true);
  assert.equal(data.checks[3].delta, -2);
  assert.equal(data.plans[1].planDelta, 5);
  assert.equal(data.days[0].unverified, true);
  assert.match(data.issues.join(""), /快照/);
});

test("同站同月修订后即使读数相同也须重读，复查保留原筛选，独立来源失败不当作零", async () => {
  const x = sample();
  const query = "year=2028&startMonth=2&endMonth=2&status=behind";
  let latest = { ...x.grid, snapshot: "d".repeat(64) };
  const fetchCheck = () =>
    readReconciliation(x.stationId, x.month, x.grid, query, async <T>(path: string) => {
      if (path === "metering?month=2028-02") return x.meter as T;
      if (path === "generation?month=2028-02") throw new ApiError("旧服务缺少计划", 404);
      if (path === "defects/stats/report?month=2028-02") throw new ApiError("无该站权限", 403);
      assert.equal(path, `reports/grid?${query}`);
      return latest as T;
    });
  await assert.rejects(fetchCheck(), /重新核对/);
  latest = { ...x.grid, snapshot: x.grid.snapshot ?? "" };
  const result = await fetchCheck();
  assert.match(result.issues.join(""), /无该站权限/);
  assert.equal(result.plans[0].available, false);
  assert.equal(result.ticketCount, undefined);
  assert.equal(result.ticketLoss, null);
  assert.equal(result.sharedLoss, null);
});

// 月报首读由页面提供。每次请求取得独立副本，便于在某个响应尚未交付时修订另一来源。
function reconciliationReader(
  x: ReturnType<typeof sample>,
  intercept?: (source: string, count: number) => Promise<void>,
) {
  const query = "year=2028&startMonth=2&endMonth=2&status=all";
  const paths = {
    grid: `reports/grid?${query}`,
    meter: `metering?month=${x.month}`,
    generation: `generation?month=${x.month}`,
    defects: `defects/stats/report?month=${x.month}`,
  };
  const counts = { grid: 0, meter: 0, generation: 0, defects: 0 };
  const run = () =>
    readReconciliation(x.stationId, x.month, structuredClone(x.grid), query, async <T>(path: string) => {
      const source = (Object.keys(paths) as (keyof typeof paths)[]).find((key) => paths[key] === path);
      assert.ok(source, path);
      const count = ++counts[source];
      await intercept?.(source, count);
      return structuredClone(x[source]) as T;
    });
  return { run, counts };
}

test("计量迟到时同月新增工单，停止显示旧差额，人工重新核对才取新值", async () => {
  const x = sample();
  x.meter.days[0].faultLossKwh = 8;
  for (const report of [x.meter, x.grid.months[0], x.grid.total]) report.analysis.faultLossKwh = 8;
  x.defects.items[0].lostKwh = 4;
  const old = await reconciliationReader(x).run();
  assert.deepEqual([old.ticketLoss, old.lossDelta], [4, 4]);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { run, counts } = reconciliationReader(x, async (source, count) => {
    if (source === "meter" && count === 1) await held;
  });
  const pending = run();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(counts, { grid: 0, meter: 1, generation: 1, defects: 1 });
  x.defects.items.push({ ...x.defects.items[0], id: "DEMO-02", version: 1, lostKwh: 7 });
  x.defects.stats.total++;
  x.defects.snapshot = "d".repeat(64);
  release();
  await assert.rejects(pending, /工单.*版本已变化.*重新核对/);
  assert.deepEqual(counts, { grid: 1, meter: 2, generation: 1, defects: 2 });
  const fresh = await reconciliationReader(x).run();
  assert.deepEqual([fresh.ticketCount, fresh.ticketLoss, fresh.lossDelta], [2, 11, -3]);
  assert.equal(fresh.sources[2], x.defects.snapshot);
});

test("工单同值换版和独立日报换版都停止本次核对，另一站仍可正常核对", async () => {
  for (const target of ["defects", "meter"] as const) {
    const x = sample();
    const { run, counts } = reconciliationReader(x, async (source, count) => {
      if (source !== target || count !== 2) return;
      x[target].snapshot = "e".repeat(64);
      if (target === "defects") x.defects.items[0].version++;
      else x.meter.days[0].version = 5;
    });
    await assert.rejects(run(), target === "defects" ? /工单.*版本已变化/ : /日报.*版本已变化/);
    assert.equal(counts[target], 2);
    const other = await reconciliationReader(sample("S2")).run();
    assert.equal(other.days[0].tickets?.[0].stationId, "S2");
    assert.deepEqual(other.issues, []);
    const fresh = await reconciliationReader(x).run();
    assert.equal(fresh.lossDelta, other.lossDelta);
    assert.notDeepEqual(fresh.sources, other.sources);
  }
});

test("空清单也核工单版本，无单不补零，出现首单后需重新核对", async () => {
  const x = sample();
  const [ticket] = x.defects.items.splice(0);
  x.defects.stats.total = 0;
  const empty = await reconciliationReader(x).run();
  assert.deepEqual([empty.ticketCount, empty.ticketLoss, empty.lossDelta], [0, null, null]);
  const { run } = reconciliationReader(x, async (source, count) => {
    if (source !== "defects" || count !== 2) return;
    x.defects.items.push({ ...ticket, lostKwh: 0 });
    x.defects.stats.total = 1;
    x.defects.snapshot = "d".repeat(64);
  });
  await assert.rejects(run(), /工单.*重新核对/);
  const fresh = await reconciliationReader(x).run();
  assert.deepEqual([fresh.ticketCount, fresh.ticketLoss, fresh.lossDelta], [1, 0, 5]);
});

test("复核出现异站、异月、缺失快照或权限变化时停止显示，旧版初读仍可查并标明未核", async () => {
  for (const [fault, message] of [
    ["station", /工单.*本站.*重新核对/],
    ["month", /日报.*月份不符.*重新核对/],
    ["snapshot", /工单.*有效快照.*重新核对/],
    ["denied", /无该站权限.*重新核对/],
  ] as const) {
    const x = sample();
    const { run } = reconciliationReader(x, async (source, count) => {
      if (count !== 2) return;
      if (source === "meter" && fault === "month") x.meter.month = "2028-01";
      if (source !== "defects") return;
      if (fault === "station") x.defects.stationId = "S2";
      if (fault === "snapshot") delete x.defects.snapshot;
      if (fault === "denied") throw new ApiError("无该站权限", 403);
    });
    await assert.rejects(run(), message);
  }
  const legacy = sample();
  delete legacy.grid.snapshot;
  delete legacy.meter.snapshot;
  delete legacy.defects.snapshot;
  const { run, counts } = reconciliationReader(legacy);
  const result = await run();
  assert.match(result.issues.join(""), /电量快照.*未核.*工单清单版本未核/);
  assert.equal(result.lossDelta, 2);
  assert.deepEqual(counts, { grid: 0, meter: 1, generation: 1, defects: 1 });
});

test("核对面板展示各自版本、完整工单号、核对范围和换版提示，不把同日记录合并", () => {
  const render = (x: ReturnType<typeof sample>) =>
    renderToStaticMarkup(createElement(ReconciliationDetails, { data: reconcileMonth(x), unit: "kWh", changed: true }))
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  const x = sample();
  const output = render(x);
  for (const label of [
    "同月来源版本已变化",
    "81.00%",
    "87.50%",
    "V2",
    "V3",
    "V4",
    "2028-02-01",
    "DEMO-01",
    "限电与故障同日 1 天",
    "日报和工单均报损 1 天",
    "日报减工单 2",
    "未报",
    "无工单",
    "不合并损失",
  ])
    assert.ok(output.includes(label), label);
  x.meter.metrics.export.planKwh = 0;
  x.meter.days[0].faultLossKwh = null;
  x.meter.days[0].version = null;
  const incomplete = render(x);
  for (const label of ["零计划，无完成率", "版本未核", "日报减工单 —", "待核"])
    assert.ok(incomplete.includes(label), label);
});

test("空月不产生零电量或同日损失结论，月报小计与当月不符要提示", () => {
  const x = sample();
  x.meter.days = [];
  x.defects.items = [];
  x.defects.stats.total = 0;
  x.grid.total.metrics.export.actualKwh = 999;
  const data = reconcileMonth(x);
  assert.equal(data.missing, 29);
  assert.equal(data.overlap, null);
  assert.equal(data.sharedLoss, null);
  assert.equal(data.lossDelta, null);
  assert.ok(data.checks.every((row) => row.value === null && row.delta === null));
  assert.match(data.issues.join(""), /小计与当月明细不一致/);
});

const singleMonth = "year=2028&startMonth=2&endMonth=2&status=behind";

function combined(x: ReturnType<typeof sample>) {
  return {
    stationId: x.stationId,
    month: x.month,
    asOf: "2028-03-01T00:01:02+08:00",
    snapshot: "d".repeat(64),
    gridSnapshot: x.grid.snapshot,
    meter: x.meter,
    generation: x.generation,
    defects: x.defects,
  };
}

async function exportSample(x: ReturnType<typeof sample>) {
  const reading = await readGridReconciliation(
    x.stationId,
    x.month,
    x.grid,
    singleMonth,
    async <T>() => structuredClone(combined(x)) as T,
  );
  return {
    stationId: x.stationId,
    month: x.month,
    role: "manager" as const,
    actorId: null,
    grid: x.grid,
    query: singleMonth,
    reading,
  };
}

test("逐日导出按原筛选复查，整闰月保留东八区日期、整数、零和空白，只列核对数据", async (t) => {
  const x = sample();
  x.defects.items[0].lostKwh = 7;
  for (const [index, lostKwh] of [0, null, 0].entries()) {
    x.defects.items.push({
      stationId: x.stationId,
      id: `虚构记录${index}`,
      version: 1,
      reportedAt: index === 2 ? "2028-02-29T15:59:59Z" : "2028-02-01T16:00:00Z",
      lostKwh,
    });
  }
  x.defects.stats.total = x.defects.items.length;
  const source = await exportSample(x);
  const newerTime = "2028-03-01T10:10:20+08:00";
  const replay = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(
      new URL(url).pathname + new URL(url).search,
      `/api/stations/S1/reports/grid/reconciliation?${singleMonth}&snapshot=${x.grid.snapshot}`,
    );
    assert.equal(options.method, "GET");
    return Response.json({ ...combined(x), asOf: newerTime });
  });
  const file = await exportGridDays(source, new AbortController().signal);
  assert.equal(replay.mock.callCount(), 1);
  assert.equal(file.name, "电力云平台-S1-2028-02-逐日核对-截至2028-03-01_00-01-02（东八区）-dddddddd-虚构.csv");
  assert.match(file.href, /^data:text\/csv;charset=utf-8,%EF%BB%BF/);
  const csv = decodeURIComponent(file.href.split(",")[1]);
  assert.ok(csv.endsWith("\r\n"));
  assert.doesNotMatch(csv, /虚构记录|DEMO-01|试算|10:10:20|undefined|null/);
  const lines = csv.slice(1, -2).split("\r\n");
  assert.equal(lines.length, 30);
  assert.match(lines[0], /虚构样例.*东八区.*kWh.*日报减工单.*核对快照/);
  assert.ok(lines.every((l) => l.split(",").length === 16));
  assert.deepEqual(lines[1].split(","), [
    '"S1"',
    '"2028-02-01"',
    "81",
    "2",
    "70",
    "4",
    '"限电"',
    "8",
    "5",
    "1",
    "1",
    "7",
    "-2",
    '"有差额"',
    '"2028-03-01T00:01:02+08:00"',
    `"${combined(x).snapshot}"`,
  ]);
  assert.deepEqual(lines[2].split(",").slice(2, 14), [
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "2",
    "1",
    "0",
    "",
    '"日报未报且工单未填全"',
  ]);
  assert.deepEqual(lines[3].split(",").slice(9, 14), ["0", "0", "", "", '"无工单"']);
  assert.match(lines[29], /2028-02-29.*1,1,0,,"日报未报"/);
});

test("同一核对反复导出稳定，同站同月同快照重新核对相差一秒也能按文件名区分", async (t) => {
  const x = sample();
  const source = await exportSample(x);
  const replay = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...combined(x), asOf: "2028-03-01T09:10:11+08:00" }),
  );
  const run = (reading = source.reading) => exportGridDays({ ...source, reading }, new AbortController().signal);
  const first = await run();
  assert.deepEqual(await run(), first);
  const asOf = "2028-03-01T00:01:03+08:00";
  const next = await run({ ...source.reading, asOf });
  assert.equal(replay.mock.callCount(), 3);
  assert.notEqual(first.name, next.name);
  assert.equal(next.name, "电力云平台-S1-2028-02-逐日核对-截至2028-03-01_00-01-03（东八区）-dddddddd-虚构.csv");
  const rows = decodeURIComponent(next.href.split(",")[1]).split("\r\n").slice(1, -1);
  assert.equal(rows.length, 29);
  assert.ok(rows.every((row) => row.split(",")[14] === `"${asOf}"`));
});

test("同月同快照前缀的逐日文件按复查站号区分，文件名与整月首列一致", async (t) => {
  const samples = ["S1", "S2", "T012345abcdef"].map(sample);
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const station = samples.find(
      (x) => new URL(url).pathname === `/api/stations/${x.stationId}/reports/grid/reconciliation`,
    );
    assert.ok(station);
    return Response.json(combined(station));
  });
  for (const x of samples) {
    const source = await exportSample(x);
    const file = await exportGridDays(source, new AbortController().signal);
    assert.equal(
      file.name,
      `电力云平台-${x.stationId}-2028-02-逐日核对-截至2028-03-01_00-01-02（东八区）-dddddddd-虚构.csv`,
    );
    const rows = decodeURIComponent(file.href.split(",")[1]).split("\r\n").slice(1, -1);
    assert.equal(rows.length, 29);
    assert.ok(rows.every((row) => row.startsWith(`"${x.stationId}",`)));
  }
});

test("逐日导出不截断或改写不安全站号，站号与月报不符时也不复查", async (t) => {
  const source = await exportSample(sample());
  const replay = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  for (const stationId of ["", " S1", "S1/其他", "S1\\S2", "..", "S1\n", "S1\u202e", "虚构站", "A".repeat(17)]) {
    const invalid = { ...source, stationId, grid: { ...source.grid, stationId } };
    assert.equal(canExportDays(invalid), false);
    await assert.rejects(exportGridDays(invalid, new AbortController().signal), /重新核对/);
  }
  assert.equal(canExportDays({ ...source, stationId: "S2" }), false);
  assert.equal(replay.mock.callCount(), 0);
});

test("月报和逐日导出只在已知快照冲突后要求重读，其他失败允许重试", async (t) => {
  const x = sample();
  const source = await exportSample(x);
  const run = () => exportGridDays(source, new AbortController().signal);
  const month = "报表数据或筛选条件已变更，请刷新后重新导出";
  assert.ok(gridExportExpired({ conflict: true, message: month }));
  assert.ok(!gridExportExpired({ conflict: false, message: month }));
  assert.ok(!gridExportExpired(undefined));
  const stale = "月报或筛选条件已变更，请刷新后重新核对";
  let reply = () => Response.json({ ...combined(x), snapshot: "e".repeat(64) });
  t.mock.method(globalThis, "fetch", async () => reply());
  function checkFailure(expired: boolean) {
    return assert.rejects(run(), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(gridExportExpired({ conflict: error.status === 409, message: error.message }), expired);
      return true;
    });
  }
  await checkFailure(true);
  reply = () => Response.json({ error: stale }, { status: 409 });
  await checkFailure(true);
  reply = () => Response.json({ error: "虚构的其他冲突" }, { status: 409 });
  await checkFailure(false);
  reply = () => Response.json({ error: stale }, { status: 503 });
  await checkFailure(false);
});

test("逐日导出拒绝来源变化、同快照不同日值、错站月、分次读取和取消", async (t) => {
  const x = sample();
  const source = await exportSample(x);
  const run = (params = source, signal = new AbortController().signal) => exportGridDays(params, signal);
  let reply = () => Response.json(combined(x));
  const replay = t.mock.method(globalThis, "fetch", async () => reply());
  for (const patch of [
    { asOf: undefined },
    { asOf: "2028-02-30T12:00:00+08:00" },
    { asOf: "2028-03-01T00:01:02Z" },
    { asOf: "2028-03-01T00:01+08:00" },
    { snapshot: "缺失" },
    { data: { ...source.reading.data, issues: ["未核"] } },
  ]) {
    const invalid = { ...source, reading: { ...source.reading, ...patch } };
    assert.equal(canExportDays(invalid), false);
    await assert.rejects(run(invalid), /重新核对/);
  }
  await assert.rejects(run({ ...source, stationId: "S2" }), /当前电站/);
  await assert.rejects(run({ ...source, month: "2028-03" }), /当前电站/);
  await assert.rejects(run({ ...source, query: singleMonth.replace("behind", "reached") }), /当前电站/);
  await assert.rejects(run(source, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(replay.mock.callCount(), 0);
  for (const patch of [
    { snapshot: "e".repeat(64) },
    { stationId: "S2" },
    { month: "2028-03" },
    { gridSnapshot: "9".repeat(64) },
  ]) {
    reply = () => Response.json({ ...combined(x), ...patch });
    await assert.rejects(run(), /重新核对/);
  }
  reply = () => Response.json(combined(x));
  x.defects.items[0].lostKwh = 4;
  await assert.rejects(run(), { status: 409 });
  x.defects.items[0].lostKwh = 3;
  x.meter.days[0].version = 8;
  await assert.rejects(run(), { status: 409 });
  x.meter.days[0].version = 4;
  for (const status of [404, 403, 409, 503]) {
    const n = replay.mock.callCount();
    reply = () => Response.json({ error: "虚构复查失败" }, { status });
    await assert.rejects(run(), status === 404 ? /无法核实/ : /虚构复查失败/);
    assert.equal(replay.mock.callCount(), n + 1);
  }
  const controller = new AbortController();
  reply = () => {
    controller.abort();
    return Response.json(combined(x));
  };
  await assert.rejects(run(source, controller.signal), { name: "AbortError" });
});

test("同一次查询绑定原筛选、站月和报表快照，显示服务截至时间，工单损失空和零保留各自含义", async () => {
  for (const station of ["S1", "S2"]) {
    const x = sample(station);
    const report = combined(x);
    report.defects.items[0].lostKwh = station === "S1" ? 0 : null;
    const calls: string[] = [];
    const result = await readGridReconciliation(station, x.month, x.grid, singleMonth, async <T>(path: string) => {
      calls.push(path);
      return report as T;
    });
    assert.deepEqual(calls, [`reports/grid/reconciliation?${singleMonth}&snapshot=${x.grid.snapshot}`]);
    assert.equal(result.snapshot, report.snapshot);
    assert.equal(result.asOf, report.asOf);
    assert.deepEqual(result.data, reconcileMonth(x));
    assert.equal(result.data.lossDelta, station === "S1" ? 5 : null);
    const html = renderToStaticMarkup(createElement(ReconciliationDetails, { ...result, unit: "kWh" }));
    assert.ok(html.includes(`<time dateTime="${report.asOf}">2028-03-01 00:01:02</time>（东八区）`));
    assert.match(html, /逐日核对.*截至.*逐日来源/);
    assert.doesNotMatch(html, /分次核对|独立读取|修订后需重新核对/);
  }
});

test("虚构月计划 · 计量与核差分别采用发电重录零首版、上网当前首版", () => {
  const x = sample("demo");
  x.generation.planVersion = 4;
  x.meter.generationPlanVersion = 4;
  const data = reconcileMonth({
    ...x,
    firstPlans: { generation: 0, export: 80 },
    firstPlanVersions: { generation: 3, export: 2 },
  });
  assert.deepEqual(
    data.plans.map((p) => [p.firstVersion, p.firstKwh, p.completionRate]),
    [
      [3, 0, 81],
      [2, 80, 87.5],
    ],
  );
  const { snapshot, asOf } = combined(x);
  const html = renderToStaticMarkup(createElement(ReconciliationDetails, { data, unit: "kWh", snapshot, asOf }));
  assert.match(html, /计划试算.*当前 V4.*本段首版 V3 · 0 kWh.*零计划，暂不计算/);
  assert.match(html, /当前 V2 · 80 kWh（本段首版）.*87\.500%/);
});

test("虚构月计划 · 原月保留撤回依据，同值重录从新段开始", () => {
  const first = {
    version: 1,
    values: { kwh: 0 },
    reason: "虚构首录",
    role: "operator" as const,
    at: "2028-02-01T08:00:00+08:00",
  };
  const withdrawn = {
    ...first,
    action: "withdraw" as const,
    before: first.values,
    after: null,
    reason: "虚构原月依据",
    at: "2028-02-01T09:00:00+08:00",
  };
  const after = { ...first, version: 2, reason: "虚构重录依据", at: "2028-02-02T08:00:00+08:00" };
  const gap = renderToStaticMarkup(
    createElement(PlanVersions, {
      unit: "kWh",
      history: {
        versions: [first],
        events: [withdrawn],
        firstVersion: null,
        firstKwh: null,
        activeVersion: null,
        activeKwh: null,
      },
    }),
  );
  assert.match(
    gap.replace(/<[^>]+>/g, ""),
    /当前未填，无有效首版。末版已撤回，尚未重录。.*撤回 V1 · 0 kWh → 未填.*虚构原月依据/,
  );
  const resumed = renderToStaticMarkup(
    createElement(PlanVersions, {
      unit: "kWh",
      history: {
        versions: [first, after],
        events: [withdrawn, { ...after, action: "reentry", reentryOf: 1, before: null, after: after.values }],
        firstVersion: 2,
        firstKwh: 0,
        activeVersion: 2,
        activeKwh: 0,
      },
    }),
  );
  assert.match(
    resumed,
    /当前 V2 · 本段首版.*已建零计划.*重录首版（承接 V1 撤回）.*0 kWh.*虚构重录依据.*原始首版.*虚构首录.*虚构原月依据/,
  );
});

test("虚构月计划 · 旧服务仅有首值时保留现值及完成率并说明依据", () => {
  const x = sample("demo");
  const data = reconcileMonth({ ...x, firstPlans: { generation: 50, export: 0 } });
  const { snapshot, asOf } = combined(x);
  const html = renderToStaticMarkup(createElement(ReconciliationDetails, { data, unit: "kWh", snapshot, asOf }));
  assert.match(html, /当前 V3 · 100 kWh.*81\.000%.*本段首版不可核（服务未提供首版号）.*当前 V2 · 80 kWh.*87\.500%/);
  assert.doesNotMatch(html, /首版 V1/);
});

test("同次核对独立显示发电和上网首版，零、断档、旧服务和缺报均不冒认", async () => {
  for (const station of ["S1", "S2"]) {
    const x = sample(station);
    const read = async (firstPlans?: unknown, firstPlanVersions?: unknown) => {
      const result = await readGridReconciliation(
        station,
        x.month,
        x.grid,
        singleMonth,
        async <T>() => ({ ...combined(x), firstPlans, firstPlanVersions }) as T,
      );
      return renderToStaticMarkup(createElement(ReconciliationDetails, { ...result, unit: "kWh" }));
    };
    const html = await read({ generation: 0, export: 100 }, { generation: 1, export: 1 });
    assert.match(html, /计划试算.*已报 1\/29 天.*当前 V3.*81\.000%.*首版 V1 · 0 kWh.*零计划/);
    assert.match(html, /当前 V2.*87\.500%.*首版 V1 · 100 kWh.*70\.000%.*补齐前不判达标/);
    assert.doesNotMatch(html, /按全额试算/);
    const partial = await read({ generation: 50, export: null }, { generation: 1, export: null });
    assert.match(partial, /首版 V1 · 50 kWh.*162\.000%.*补齐前不判达标.*本段首版不可核/);
    assert.doesNotMatch(await read(), /首版 V1/);
    for (const first of [null, [], {}, { generation: -1, export: 5 }, { generation: 1, export: 0.5 }])
      await assert.rejects(read(first), /月计划首版/);
    x.generation.planVersion = 1;
    await assert.rejects(read({ generation: 99, export: 80 }), /月计划首版/);
    const current = await read({ generation: 100, export: 80 }, { generation: 1, export: 1 });
    assert.equal(current.slice(current.indexOf("计划试算")).match(/首版 V1/g)?.length, 1);
  }
});

test("仅取两侧全报日，同一日部分工单缺值时排除整天，零损失仍是可比日", () => {
  const x = sample();
  x.defects.items.push({ ...x.defects.items[0], id: "B", lostKwh: 2 });
  x.defects.stats.total++;
  assert.deepEqual(reconcileMonth(x).pairedLoss, { daily: 5, tickets: 5 });
  x.defects.items[0].lostKwh = null;
  assert.equal(reconcileMonth(x).pairedLoss, null);
  x.defects.items[0].lostKwh = 0;
  assert.deepEqual(reconcileMonth(x).pairedLoss, { daily: 5, tickets: 2 });
});

test("闰日跨月只移动所选工单的已填量，原月与次月合计不变，未知基数不按零填", async () => {
  const x = sample();
  x.defects.items[0].lostKwh = 15;
  x.defects.items.push({ ...x.defects.items[0], id: "B", reportedAt: "2028-02-29T23:59:59+08:00", lostKwh: 7 });
  x.defects.stats.total++;
  const next = { stationId: x.stationId, month: "2028-03", known: 1, total: 2, reportedKwh: 81 };
  const read = (nextMonthLoss: unknown) =>
    readGridReconciliation(
      x.stationId,
      x.month,
      x.grid,
      singleMonth,
      async <T>() => ({ ...combined(x), nextMonthLoss }) as T,
    );
  const report = await read(next);
  const copy = structuredClone(report);
  const { data } = report;
  assert.deepEqual(assumeTransfer(data, "B", "4"), { retained: 3, shifted: 4, current: 18, following: 85 });
  assert.deepEqual(assumeTransfer(data, "B", "0"), { retained: 7, shifted: 0, current: 22, following: 81 });
  assert.deepEqual(assumeTransfer(data, "B", "7"), { retained: 0, shifted: 7, current: 15, following: 88 });
  assert.equal(assumeTransfer(data, "B", ""), null);
  assert.equal(assumeTransfer(data, "unknown", "2"), null);
  for (const text of ["8", "-1", "1.5", "1e0", " 2", "2,000", "9007199254740993"])
    assert.ok(assumeTransfer(data, "B", text)?.error);
  assert.deepEqual(copy, report);
  const html = renderToStaticMarkup(createElement(ReconciliationDetails, { ...report, unit: "kWh" }));
  assert.match(html, /工单试算.*只比较.*1 天.*5 kWh.*15 kWh.*分摊至2028 年 3 月.*选择分摊工单/);
  const missing = (await read({ ...next, known: 0, reportedKwh: null })).data;
  assert.equal(assumeTransfer(missing, "B", "4")?.following, null);
  const zero = (await read({ ...next, reportedKwh: 0 })).data;
  assert.equal(assumeTransfer(zero, "B", "4")?.following, 4);
  for (const legacy of [null, undefined]) assert.equal(assumeTransfer((await read(legacy)).data, "B", "2"), null);
  for (const patch of [
    { stationId: "S2" },
    { month: "2028-02" },
    { month: "2028-04" },
    { known: 3 },
    { known: 0 },
    { total: -1 },
    { total: 1.2 },
    { reportedKwh: null },
    { reportedKwh: -1 },
    { reportedKwh: 1_000_000_001 },
  ])
    await assert.rejects(read({ ...next, ...patch }), /次月/);
});

test("相邻两次同月核对列出实绩和计划版次的变化，分次读取及未变化时不保留旧值", async () => {
  const x = sample();
  const report = await readGridReconciliation(
    x.stationId,
    x.month,
    x.grid,
    singleMonth,
    async <T>() => combined(x) as T,
  );
  const previous = readingSummary(structuredClone(report.data), "2028-02-29T23:30:00+08:00", report.snapshot);
  assert.ok(previous);
  assert.equal(readingSummary(report.data, report.asOf), undefined);
  assert.equal(readingSummary(report.data, undefined, report.snapshot), undefined);
  assert.equal(readingSummary({ ...report.data, issues: ["合计不符"] }, report.asOf, report.snapshot), undefined);
  const show = (changed: boolean, asOf?: string) =>
    renderToStaticMarkup(createElement(ReconciliationDetails, { ...report, unit: "kWh", previous, changed, asOf }));
  assert.doesNotMatch(show(true, report.asOf), /上次核对 →/);
  Object.assign(previous.plans[0], { actualKwh: 62, version: 2 });
  const html = show(true, report.asOf);
  assert.match(html, /上次核对 → 本次核对.*2028-02-29 23:30:00.*实绩 62.*81.*100 V2 → 100 V3.*\+19 kWh/);
  assert.doesNotMatch(show(false, report.asOf), /上次核对 →/);
  assert.doesNotMatch(show(true), /上次核对 →|工单试算/);
  Object.assign(previous.plans[0], { actualKwh: null, count: 0 });
  assert.match(show(true, report.asOf), /实绩 未报.*缺报，暂不计算/);
});

test("虚构月报两日读数相抵仍可展开逐日变化，区分补报零值与未报并保留单位", async () => {
  const x = sample();
  const first = x.meter.days[0];
  Object.assign(first, { generationKwh: 80, exportKwh: 69, auxiliaryKwh: 0 });
  const second = {
    ...first,
    date: "2028-02-02",
    generationKwh: 1,
    exportKwh: 1,
    auxiliaryKwh: null,
    limited: null,
    curtailedKwh: null,
    faultLossKwh: null,
  };
  x.meter.days.push(second);
  x.generation.missingDates.shift();
  for (const { metrics } of [x.meter, x.grid.months[0], x.grid.total]) {
    metrics.generation.dayCount = 2;
    metrics.export.dayCount = 2;
    metrics.auxiliary = { ...metrics.auxiliary, actualKwh: 0, dayCount: 1 };
  }
  const read = (snapshot: string) =>
    readGridReconciliation(
      x.stationId,
      x.month,
      x.grid,
      singleMonth,
      async <T>() => ({ ...combined(x), snapshot }) as T,
    );
  const before = await read("d".repeat(64));
  const previous = readingSummary(before.data, before.asOf, before.snapshot);
  Object.assign(first, {
    generationKwh: 81,
    exportKwh: 70,
    importKwh: 0,
    auxiliaryKwh: 1,
    curtailedKwh: 0,
    limited: false,
    generationVersion: 3,
    version: 5,
  });
  Object.assign(second, { generationKwh: 0, exportKwh: 0, generationVersion: 3, version: 5 });
  x.grid.snapshot = "f".repeat(64);
  x.meter.snapshot = "1".repeat(64);
  for (const { metrics, analysis } of [x.meter, x.grid.months[0], x.grid.total]) {
    analysis.curtailedKwh = 0;
    analysis.limitedDays = 0;
    metrics.import = { ...metrics.import, actualKwh: 0, dayCount: 1 };
    metrics.auxiliary.actualKwh = 1;
  }
  const after = await read("e".repeat(64));
  const html = renderToStaticMarkup(
    createElement(ReconciliationDetails, { ...after, unit: "万 kWh", previous, changed: true }),
  );
  assert.match(html, /发电量 · 当月已报合计 0\.0081 万 kWh → 0\.0081 万 kWh · 2 天读数变化/);
  assert.match(html, /2028-02-01.*0\.0080 → 0\.0081.*\+0\.0001 万 kWh.*2028-02-02.*0\.0001 → 0\.0000.*-0\.0001 万 kWh/);
  assert.match(html, /上网电量 · 当月已报合计.*0\.0069 → 0\.0070/);
  assert.match(html, /下网电量 · 当月已报合计 未报 → 0\.0000 万 kWh · 1 天读数变化.*未报 → 0\.0000/);
  assert.match(html, /综合厂用电量 · 当月已报合计.*0\.0000 → 0\.0001/);
  assert.match(html, /限电量 · 当月已报合计.*0\.0008 → 0\.0000/);
  assert.match(html, /限电天数 · 当月已报合计 1 天 → 0 天.*限电 → 未限电/);
  assert.doesNotMatch(html, /损失变化 ·/);
});

test("重新核对显示损失变化，实报零、未核和跨日变动按东八区逐日对照", async () => {
  const x = sample();
  const read = () =>
    readGridReconciliation(x.stationId, x.month, x.grid, singleMonth, async <T>() => structuredClone(combined(x)) as T);
  const first = await read();
  const ticket = { ...x.defects.items[0], id: "DEMO-02", lostKwh: null };
  x.defects.items.push(ticket);
  x.defects.stats.total++;
  const pending = await read();
  const render = (before: typeof pending, after: typeof pending, unit: "kWh" | "万 kWh" = "kWh") =>
    renderToStaticMarkup(
      createElement(ReconciliationDetails, {
        ...after,
        unit,
        changed: true,
        previous: readingSummary(before.data, before.asOf, before.snapshot),
      }),
    );
  const pendingHtml = render(first, pending);
  const corrected = structuredClone(first);
  corrected.data.days[0].fault = 3;
  corrected.data.days[0].delta = 0;
  assert.match(render(first, corrected), /日报损失 5 → 3.*工单已填 1\/1 → 1\/1 单.*日报减工单 2 → 0/);
  assert.doesNotMatch(render(first, { ...corrected, data: { ...corrected.data, issues: ["金额不符"] } }), /损失变化 ·/);
  assert.match(pendingHtml, /损失变化 · 1 天.*2028-02-01.*已填 1\/1 → 1\/2 单.*日报减工单 2 → 未核/);
  assert.doesNotMatch(render(pending, pending), /损失变化 ·/);
  // 退回重提只加版本，尚未确认电量时不推算损失变化。
  ticket.version += 2;
  assert.doesNotMatch(render(pending, await read()), /损失变化 ·/);
  x.defects.items[1].lostKwh = 0;
  const zero = await read();
  assert.match(render(pending, zero), /已填 1\/2 → 2\/2 单.*已填合计 3 → 3.*日报减工单 未核 → 2/);
  x.defects.items[1].lostKwh = 4;
  const confirmed = await read();
  assert.match(render(pending, confirmed), /已填合计 3 → 7.*日报减工单 未核 → -2/);
  assert.match(render(pending, confirmed, "万 kWh"), /已填合计 0\.0003 → 0\.0007.*日报减工单 未核 → -0\.0002/);
  x.defects.items[1].reportedAt = "2028-02-28T16:00:00Z";
  const moved = await read();
  assert.match(render(confirmed, moved), /损失变化 · 2 天.*2028-02-01.*2028-02-29.*无工单 → 4.*日报减工单 未核 → 未核/);
  for (const bad of [{ asOf: undefined }, { snapshot: undefined }, { data: { ...pending.data, issues: ["未核"] } }]) {
    const unverified = { ...pending, ...bad };
    assert.doesNotMatch(render(unverified, confirmed), /损失变化 ·/);
    assert.doesNotMatch(render(confirmed, unverified), /损失变化 ·/);
  }
  assert.equal(first.data.days[0].ticketLoss, 3);
});

test("同次查询只接受本站单月和合法快照，错站、跨月、重复参数或条件不符均不发起读取", async () => {
  const x = sample();
  let calls = 0;
  const check = (query: string, station = x.stationId) =>
    readGridReconciliation(station, x.month, x.grid, query, async () => {
      calls++;
      throw new Error("不应发起读取");
    });
  await assert.rejects(check(singleMonth, "S2"), ApiError);
  await assert.rejects(check(singleMonth.replace("endMonth=2", "endMonth=3")), ApiError);
  await assert.rejects(check(`${singleMonth}&snapshot=old`), ApiError);
  await assert.rejects(check(singleMonth.replace("behind", "reached")), ApiError);
  x.grid.snapshot = "A".repeat(64);
  await assert.rejects(check(singleMonth), /快照格式异常/);
  assert.equal(calls, 0);
});

test("同次查询不接受错版、异站、非法日期、缺项或与日报矛盾的来源，不另取数据替换", async () => {
  const x = sample();
  const original = combined(x);
  const { meter, generation, defects } = original;
  const day = meter.days[0];
  const ticket = defects.items[0];
  const invalid = [
    null,
    { ...original, stationId: "S2" },
    { ...original, month: "2028-01" },
    { ...original, gridSnapshot: "f".repeat(64) },
    { ...original, snapshot: "E".repeat(64) },
    ...["2027-02-29T00:00:00+08:00", "2028-02-29T12:00:00Z", "2028-02-29T00:00+08:00", null].map((asOf) => ({
      ...original,
      asOf,
    })),
    ...[
      null,
      { stationId: "S2" },
      { month: "2028-03" },
      { planVersion: 0 },
      { planKwh: 101 },
      { missingDates: [] },
    ].map((patch) => ({ ...original, generation: patch && { ...generation, ...patch } })),
    ...[
      null,
      { snapshot: undefined },
      { month: "2028-03" },
      { stationId: "S2" },
      { exportPlanVersion: 3 },
      { analysis: { ...meter.analysis, faultLossKwh: 6 } },
      { days: [{ ...day, version: 0 }] },
      { days: [{ ...day, generationVersion: null }] },
      { days: [{ ...day, faultLossKwh: 6 }] },
      { days: [{ ...day, auxiliaryKwh: 0 }] },
      { days: [{ ...day, importKwh: 5 }] },
    ].map((patch) => ({ ...original, meter: patch && { ...meter, ...patch } })),
    ...[
      null,
      { stationId: "S2" },
      { snapshot: "" },
      { stats: { stationId: "S1", total: 0 } },
      { items: [{ ...ticket, version: 0 }] },
      { items: [{ ...ticket, stationId: "S2" }] },
      { items: [{ ...ticket, reportedAt: "2028-03-01T00:00:00+08:00" }] },
    ].map((patch) => ({ ...original, defects: patch && { ...defects, ...patch } })),
  ];
  for (const [index, value] of invalid.entries()) {
    let calls = 0;
    const result = readGridReconciliation(x.stationId, x.month, x.grid, singleMonth, async <T>() => {
      calls++;
      return value as T;
    });
    await assert.rejects(result, ApiError, `异常样例 ${index}`);
    assert.equal(calls, 1);
  }
});

test("冲突、权限、超时和仅带 404 属性的普通异常均不触发分次查询", async () => {
  const x = sample();
  for (const failure of [
    ...[400, 401, 403, 409, 500].map((status) => new ApiError("读取失败", status)),
    new DOMException("读取超时", "TimeoutError"),
    Object.assign(new Error("无响应"), { status: 404 }),
  ]) {
    let calls = 0;
    const result = readGridReconciliation(x.stationId, x.month, x.grid, singleMonth, async () => {
      calls++;
      throw failure;
    });
    await assert.rejects(result, (error) => error === failure);
    assert.equal(calls, 1);
  }
});

test("仅旧表缺快照或新接口明确 404 时保留分次复查、人工刷新和醒目说明", async () => {
  for (const hasSnapshot of [false, true]) {
    const x = sample();
    if (!hasSnapshot) delete x.grid.snapshot;
    const calls: string[] = [];
    const result = await readGridReconciliation(x.stationId, x.month, x.grid, singleMonth, async <T>(path: string) => {
      calls.push(path);
      if (path.startsWith("reports/grid/reconciliation?")) throw new ApiError("报表不存在", 404);
      if (path === `reports/grid?${singleMonth}`) return x.grid as T;
      if (path === `metering?month=${x.month}`) return x.meter as T;
      if (path === `generation?month=${x.month}`) return x.generation as T;
      assert.equal(path, `defects/stats/report?month=${x.month}`);
      return x.defects as T;
    });
    assert.equal(calls.filter((path) => path.startsWith("reports/grid/reconciliation?")).length, Number(hasSnapshot));
    assert.equal(calls.filter((path) => path.startsWith("defects/")).length, 2);
    assert.equal(calls.filter((path) => path.startsWith("metering?")).length, 2);
    assert.equal(result.data.lossDelta, 2);
    assert.equal(result.asOf, undefined);
    const html = renderToStaticMarkup(createElement(ReconciliationDetails, { ...result, unit: "kWh" }));
    assert.match(html, /分次核对 · 各来源时间可能不同/);
    assert.doesNotMatch(html, /同一次查询|截至/);
  }
});
