import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DeviceTypeFilter } from "../src/app/dashboard/devices/device-register";
import { defaults, filterDevices, withCatalog } from "../src/app/dashboard/devices/register-rows";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备台账在类型候选暂缺时显示当前筛选值，改选和重置后随之更新", () => {
  const devices = withCatalog("sample", [{ id: "sample-1", name: "虚构设备甲", type: "虚构甲类", status: "normal" }]);
  const applied = { ...defaults, type: "虚构甲类" };
  const draft = { ...applied, type: "虚构乙类" };
  function displayed(value: string) {
    const field = createElement(DeviceTypeFilter, { devices, value, onChange: () => undefined });
    return renderToStaticMarkup(field).replace(/<[^>]+>/g, "");
  }

  assert.equal(filterDevices(devices, applied).length, 1);
  assert.equal(displayed(draft.type), "虚构乙类");
  assert.equal(filterDevices(devices, draft).length, 0);
  assert.equal(filterDevices(devices, { ...applied, query: "虚构设备丙" }).length, 0);
  assert.equal(displayed(applied.type), "虚构甲类");
  assert.equal(displayed(defaults.type), "全部类型");
});
