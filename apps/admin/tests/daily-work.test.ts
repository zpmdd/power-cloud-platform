import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyValues, detailInputs, detailPatch } from "../src/app/dashboard/metering/daily-details";
import { availableDays, type Reading } from "../src/app/dashboard/metering/metering";
import assert from "node:assert/strict";
import { test } from "node:test";

const day: Reading = {
  date: "2028-02-29",
  generationKwh: 245670,
  generationVersion: 2,
  exportKwh: 223501,
  importKwh: 0,
  auxiliaryKwh: null,
  curtailedKwh: 0,
  faultLossKwh: 100,
  limited: false,
  version: 1,
  details: {
    weather: "晴",
    irradiationMethod: "虚构样表",
    irradiationMJPerM2: 18.123456,
    averageWindMs: 1.5,
    peakLoadMW: 2.6,
    externalLossKwh: 1452,
    onDuty: "虚构班组",
    brief: "虚构记录\n当日已复核",
    note: "初报",
  },
};

test("跨月新增日期包含仅填发电量的日期和空白日期", () => {
  const generationOnly: Reading = {
    date: "2028-02-28",
    generationKwh: 234560,
    generationVersion: 1,
    exportKwh: null,
    importKwh: null,
    auxiliaryKwh: null,
    curtailedKwh: null,
    faultLossKwh: null,
    limited: null,
    version: null,
  };
  assert.deepEqual(availableDays({ startDate: generationOnly.date, endDate: "2028-03-01" }, [generationOnly, day]), [
    "2028-02-28",
    "2028-03-01",
  ]);
});

test("查看虚构日报时各口径带单位，保留零值、缺报和简报换行", () => {
  const html = renderToStaticMarkup(createElement(DailyValues, { stationName: "虚构示例站", day, unit: "万 kWh" }));
  for (const label of ["日调度限负荷损失电量", "日设备故障损失电量", "日外部原因及计划检修损失电量"]) {
    assert.ok(html.includes(`${label}</span><span class="whitespace-nowrap">（万 kWh）</span>`), label);
  }
  const text = html.replace(/<[^>]+>/g, "");
  for (const [name, value] of [
    ["电站名称", "虚构示例站"],
    ["填报日期", day.date],
    ["天气情况", "晴"],
    ["总辐射量计量方式", "虚构样表"],
    ["日总辐射量（MJ/m²）", "18.123456"],
    ["日平均风速（m/s）", "1.5"],
    ["日最高负荷（MW）", "2.6"],
    ["日发电量（万 kWh）", "24.5670"],
    ["日上网电量（万 kWh）", "22.3501"],
    ["日下网电量（万 kWh）", "0.0000"],
    ["综合厂用电量（万 kWh）", "—"],
    ["日外部原因及计划检修损失电量（万 kWh）", "0.1452"],
    ["是否限电", "否"],
    ["出勤人员", "虚构班组"],
    ["日生产简报", "虚构记录\n当日已复核"],
    ["备注", "初报"],
  ])
    assert.ok(text.includes(name + value), name);
});

test("修订仅提交改动的详情，外部损失换回整数电量并清空旧备注", () => {
  const inputs = detailInputs(day.details, "万 kWh");
  const form = { ...inputs, averageWindMs: "2.123456", externalLossKwh: "0.1032", note: "", brief: "虚构简报\n已复核" };
  assert.deepEqual(detailPatch(form, day.details, "万 kWh"), {
    patch: { averageWindMs: 2.123456, externalLossKwh: 1032, note: null, brief: "虚构简报\n已复核" },
    errors: {},
  });
});
