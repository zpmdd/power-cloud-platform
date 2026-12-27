import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DailyValues, DetailFields, detailInputs, detailPatch } from "../src/app/dashboard/metering/daily-details";
import type { Reading } from "../src/app/dashboard/metering/metering";
import assert from "node:assert/strict";
import { test } from "node:test";

test("虚构日报按原因填报损失，预览和回看区分缺报、零值与原有读数", () => {
  const day: Reading = {
    date: "2028-03-02",
    generationKwh: null,
    generationVersion: null,
    version: 1,
    exportKwh: null,
    importKwh: null,
    auxiliaryKwh: null,
    limited: null,
    curtailedKwh: 810,
    faultLossKwh: 75,
  };
  function view(row: Reading) {
    return renderToStaticMarkup(
      createElement(DailyValues, { day: row, stationName: "虚构示例站", unit: "万 kWh" }),
    ).replace(/<[^>]+>/g, "");
  }
  assert.ok(view(day).includes("日调度限负荷损失电量（万 kWh）—日设备故障损失电量（万 kWh）—"));
  const inputs = { ...detailInputs(day.details, "万 kWh"), dispatchLimitLossKwh: "0.0462", equipmentFaultLossKwh: "0" };
  const preview = renderToStaticMarkup(
    createElement(DetailFields, { inputs, unit: "万 kWh", change: () => undefined, disabled: false, errors: {} }),
  );
  assert.ok(preview.includes("462 kWh") && preview.includes("0 kWh"));
  const { patch, errors } = detailPatch(inputs, day.details, "万 kWh");
  assert.deepEqual(errors, {});
  assert.deepEqual(patch, { dispatchLimitLossKwh: 462, equipmentFaultLossKwh: 0 });
  const text = view({ ...day, details: patch });
  assert.ok(text.includes("日调度限负荷损失电量（万 kWh）0.0462日设备故障损失电量（万 kWh）0.0000"));
  assert.ok(text.includes("限电量（万 kWh）0.0810故障损失电量（万 kWh）0.0075"));
  const revised = { ...detailInputs(patch, "kWh"), equipmentFaultLossKwh: "17" };
  assert.deepEqual(detailPatch(revised, patch, "kWh").patch, { equipmentFaultLossKwh: 17 });
});
