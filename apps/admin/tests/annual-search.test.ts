import type { Defect } from "../src/app/dashboard/defects/defects";
import { selectOrder } from "../src/app/dashboard/defects/selection";
import type { InspectionList } from "../src/app/dashboard/inspections/inspection";
import type { ProductionTask } from "../src/app/dashboard/production/production";
import { allPlans, annualRows, matches, nameChoice, recordPath, summarize } from "../src/app/dashboard/records/records";
import assert from "node:assert/strict";
import test from "node:test";

const stationId = "S1";
const first = "a0123456789abc0000abcdef9876543f";
const second = "a0123456789abc1111abcdef9876543f";
const at = "2026-12-28T10:00:00+08:00";

test("名称候选与全部范围分开，保留空白、特殊前缀与长名称原文", () => {
  const defaults = ["全部工作计划", "全部生产方案", "全部设备类型"];
  for (const name of [...defaults, "虚构  计划", "「全部工作计划」", "#原文", "生产".repeat(80)]) {
    assert.equal(nameChoice(name), `「${name}」`);
    assert.ok(!defaults.includes(nameChoice(name)));
  }
});
const common = {
  id: first,
  stationId,
  planId: "P1",
  title: "虚构巡视A",
  workPlan: "虚构工作计划A",
  plannedDate: "2027-01-02",
  plannedEndDate: "2027-01-06",
  status: "archived" as const,
  version: 7,
  result: "虚构已完成",
  assignedAt: at,
  updatedAt: at,
  submitCount: 3,
  returnCount: 2,
};
const list: InspectionList = {
  stationId,
  workPlans: ["没有实际记录的虚构计划"],
  items: [
    common,
    {
      ...common,
      id: second,
      workPlan: "虚构工作计划B",
      title: "虚构巡视B",
      status: "assigned",
      version: 1,
      result: "",
      submitCount: 0,
      returnCount: 0,
    },
  ],
  summary: {
    total: 2,
    byStatus: { assigned: 1, archived: 1, returned: 0, submitted: 0 },
    executedCount: 1,
    returnedTaskCount: 1,
    returnCount: 2,
    executionRate: 50,
    archiveRate: 50,
  },
};
const january = { year: "2027", from: "2027-01-06", to: "2027-01-08" };

test("巡检按派单归年，工作计划、任务名和编号可单查或与计划期、状态叠加", () => {
  const rows = annualRows(list, stationId, "inspections", "2026");
  assert.ok(rows);
  assert.deepEqual(annualRows(list, stationId, "inspections", "2027"), []);
  const workPlan = common.workPlan;
  for (const query of [workPlan, "  虚构巡视a ", first.toUpperCase(), `#${first}`, "# 0000"]) {
    const found = summarize(rows, 12, "all", query, january);
    assert.deepEqual(
      found.selected.map((row) => row.id),
      [first],
    );
    assert.equal(found.counts[11], 2);
    assert.equal(found.archived, 1);
    assert.equal(found.inMonth, 1);
    assert.deepEqual(found.byStatus, { archived: 1 });
    assert.deepEqual(found.planNames, [workPlan, "虚构工作计划B"]);
  }
  assert.equal(summarize(rows, 0, "all", "虚构巡视").selected.length, 2);
  assert.equal(summarize(rows, 0, "all", "#虚构巡视").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "12345").selected.length, 2);
  assert.equal(summarize(rows, 12, "assigned", "", january, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 12, "archived", "虚构巡视B", january, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 12, "archived", "巡视", january, workPlan).selected.length, 1);
  assert.equal(summarize(rows, 12, "all", "", { ...january, from: "2027-01-07" }, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 11, "all", "", january, workPlan).selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "", allPlans, "虚构工作计划").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "").selected.length, 2);
  assert.equal(annualRows(list, "S2", "inspections", "2026"), undefined);
  assert.equal(
    annualRows({ ...list, items: [common, { ...common, stationId: "S2" }] }, stationId, "inspections", "2026"),
    undefined,
  );
});

test("旧巡检单缺原工作计划时仍可查标题，不能以占位文字和现行方案命中", () => {
  const rows = annualRows(
    { ...list, items: [{ ...common, workPlan: undefined, plannedDate: undefined }] },
    stationId,
    "inspections",
    "2026",
  );
  assert.ok(rows);
  const found = summarize(rows, 0, "all", common.title);
  assert.deepEqual(found.planNames, []);
  assert.equal(found.selected[0].inspectionPlan?.workPlan, "未记录");
  assert.equal(summarize(rows, 0, "all", "未记录").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", list.workPlans?.[0] ?? "").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "P1").selected.length, 0);
});

test("生产按开始日归年，同名快照可按原号区分，并保留标题与方案的分别检索", () => {
  const task: ProductionTask = {
    id: first,
    stationId,
    planId: "P1",
    planName: "虚构年末计划",
    title: "虚构跨年工作",
    status: "assigned",
    startDate: "2026-12-31",
    endDate: "2027-01-03",
    result: "",
    version: 1,
    history: [],
    category: "示例",
    cycle: "年",
    items: [],
    itemResults: {},
  };
  const tasks = [task, { ...task, id: second, title: "虚构第二项", planId: "P2" }];
  const rows = annualRows(tasks, stationId, "production", "2026");
  assert.ok(rows);
  assert.deepEqual(annualRows(tasks, stationId, "production", "2027"), []);
  assert.equal(summarize(rows, 0, "all", "年末").selected.length, 2);
  assert.deepEqual(summarize(rows, 0, "all", "").planNames, [task.planName]);
  assert.deepEqual(
    summarize(rows, 12, "assigned", "跨年", allPlans, task.planName).selected.map((x) => x.id),
    [first],
  );
  assert.deepEqual(
    summarize(rows, 12, "all", `#${second}`, allPlans, task.planName).selected.map((x) => x.id),
    [second],
  );
  assert.equal(annualRows(tasks, stationId, "defects", "2026"), undefined);
});

const defect = {
  id: "DEF-01",
  stationId,
  deviceId: "D1",
  deviceName: "示例设备甲",
  deviceType: "虚构类型甲",
  categoryId: "C1",
  categoryName: "示例分类",
  description: "温度异常甲",
  location: "虚构区域",
  level: "general",
  shutdown: false,
  lostKwh: null,
  reportedAt: at,
  status: "reported",
  version: 1,
  result: "虚构结果",
} satisfies Defect;
const other = {
  ...defect,
  id: "DEF-02",
  deviceId: "D2",
  deviceName: "示例设备乙",
  deviceType: "虚构类型乙",
  description: "温度异常乙",
};

test("缺陷普通词按原编号、设备名或描述分别查找，井号只查编号", () => {
  const rows = annualRows([defect, other], stationId, "defects", "2026");
  assert.ok(rows);
  const search = (query: string) => summarize(rows, 12, "reported", query).selected.map((row) => row.id);
  assert.deepEqual(
    ["", "#DEF-01", "示例设备甲", "温度异常甲", "温度异常"].map((q) => search(q).length),
    [2, 1, 1, 1, 2],
  );
  for (const query of ["def-01", " # def-01 ", "设备甲", "  异常甲 "]) {
    assert.deepEqual(search(query), [defect.id]);
  }
  assert.deepEqual(search("#DEF-0"), [defect.id, other.id]);
  for (const query of ["#设备", "#温度异常", "甲 · 温度", "虚构结果", "示例分类", "虚构区域", "虚构类型甲"]) {
    assert.deepEqual(search(query), []);
  }
  assert.deepEqual(summarize(rows, 0, "all", "").planNames, []);
});

test("缺陷类型取本站报缺年度原值，与月份、关键词、状态取交集，不改变全年统计", () => {
  const archived = { ...defect, id: "DEF-03", status: "archived" as const };
  const november = { ...defect, id: "DEF-04", reportedAt: at.replace("-12-", "-11-") };
  const older = { ...defect, id: "DEF-05", deviceType: "往年类型", reportedAt: at.replace("2026", "2025") };
  const data = [defect, other, archived, november, older];
  const rows = annualRows(data, stationId, "defects", "2026");
  assert.ok(rows);
  const found = summarize(rows, 12, "archived", "温度", allPlans, "", defect.deviceType);
  assert.deepEqual(
    found.selected.map((row) => row.id),
    [archived.id],
  );
  assert.equal(found.inMonth, 2);
  assert.deepEqual(found.byStatus, { reported: 1, archived: 1 });
  assert.deepEqual(new Set(found.deviceTypes), new Set([defect.deviceType, other.deviceType]));
  assert.equal(found.archived, 1);
  assert.deepEqual(found.counts.slice(10), [1, 3]);
  assert.equal(summarize(rows, 12, "all", "#DEF-02", allPlans, "", defect.deviceType).selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "", allPlans, "", "虚构类型").selected.length, 0);
  assert.equal(summarize(rows, 0, "all", "").selected.length, 4);
  assert.equal(annualRows([defect, { ...other, stationId: "S2" }], stationId, "defects", "2026"), undefined);
  const previous = annualRows(data, stationId, "defects", "2025");
  assert.ok(previous);
  assert.deepEqual(summarize(previous, 0, "all", "").deviceTypes, [older.deviceType]);
});

test("旧缺陷缺项或空白不生成候选或可搜索的占位，真实同名类型可单查", () => {
  const old = { ...defect, description: "  " };
  Reflect.deleteProperty(old, "deviceName");
  Reflect.deleteProperty(old, "deviceType");
  const named = { ...other, deviceType: "全部设备类型" };
  const rows = annualRows(
    [old, named, { ...other, id: "DEF-03", deviceType: "  " }, { ...other, id: "DEF-04", deviceType: null }],
    stationId,
    "defects",
    "2026",
  );
  assert.ok(rows);
  const found = summarize(rows, 0, "all", "#DEF-01");
  assert.deepEqual(found.deviceTypes, [named.deviceType]);
  assert.equal(summarize(rows, 0, "all", "#DEF-04").selected[0].defect?.deviceType, undefined);
  assert.equal(found.selected[0].title, "设备名未记录 · 缺陷描述未记录");
  for (const query of ["未记录", "undefined", "null"])
    assert.equal(summarize(rows, 0, "all", query).selected.length, 0);
  const selected = summarize(rows, 0, "all", "", allPlans, "", named.deviceType).selected;
  assert.deepEqual(
    selected.map((row) => row.id),
    [named.id],
  );
});

test("同名设备、同文缺陷可分别按完整编号回查原单，异站同号和另一单均不匹配", () => {
  const data = [
    { ...defect, id: first },
    { ...defect, id: second, deviceId: other.deviceId },
  ];
  const rows = annualRows(data, stationId, "defects", "2026");
  assert.ok(rows);
  assert.equal(summarize(rows, 0, "all", defect.description).selected.length, 2);
  for (const item of data) {
    const ids: string[] = summarize(rows, 0, "all", `#${item.id}`).selected.map((row) => row.id);
    assert.deepEqual(ids, [item.id]);
    const [id] = ids;
    assert.equal(recordPath(stationId, "defects", id), `/stations/${stationId}/defects/${id}`);
    const detail = { ...item, history: [] };
    assert.ok(matches(detail, stationId, "defects", id));
    assert.ok(!matches(detail, "S2", "defects", id));
    assert.ok(!matches(detail, stationId, "defects", id === first ? second : first));
    assert.equal(selectOrder(data, stationId, first, id), item);
  }
});
