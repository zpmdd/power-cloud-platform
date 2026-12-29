import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordFilters } from "../src/app/dashboard/equipment/record-filters";
import { EditRecord } from "../src/app/dashboard/equipment/record-table";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构事件查询在默认和已填条件下均保留查询标签和自述类别及搜索顺序", () => {
  const station = { id: "demo", name: "虚构电站", capacityMW: 1 };
  const project = "虚构项目部";
  for (const filled of [false, true]) {
    const html = renderToStaticMarkup(
      createElement(RecordFilters, {
        scope: { station, stations: [station], update: () => undefined },
        events: true,
        incident: true,
        projects: { [project]: project },
        current: {
          project: filled ? project : "",
          category: filled ? "equipment" : "",
          status: filled ? "reported" : "",
          q: filled ? "虚构标牌" : "",
          accidentType: "",
          loanStatus: "",
        },
        filter: () => undefined,
        filtering: filled,
        invalidRange: false,
        reset: () => undefined,
      }),
    );
    const labels = [...html.matchAll(/<label for="([^"]+)"[^>]*>([^<]+)<\/label>/g)];
    assert.deepEqual(
      labels.map((match) => match[2]),
      ["项目部", "电站名称", "类型", "状态", "关键字", "事故类别（自述）"],
    );
    for (const [, id, name] of labels) {
      const control = html.match(new RegExp(`<(?:button|input) [^>]*id="${id}"[^>]*>`))?.[0];
      assert.ok(control?.includes(`aria-label="${name === "关键字" ? "关键词" : name}"`));
    }
    const text = html.replace(/<[^>]*>/g, "").replace(/\s/g, "");
    assert.ok(
      text.includes(
        filled
          ? "项目部「虚构项目部」电站名称虚构电站类型设备状态已登记"
          : "项目部全部项目部电站名称虚构电站类型全部类型状态全部状态",
      ),
    );
    assert.ok(text.includes("关键字搜索重置事故类别（自述）全部事故类别（自述）"));
    if (filled) assert.ok(html.includes('value="虚构标牌"'));
  }
});

test("虚构事件修改按钮在未选和单选时分别显示禁用和可用", () => {
  for (const id of [undefined, "demo-event"]) {
    const html = renderToStaticMarkup(createElement(EditRecord, { id, open: () => undefined }));
    assert.match(html, /修改<\/button>/);
    assert.equal(html.includes('disabled=""'), id === undefined);
  }
});
