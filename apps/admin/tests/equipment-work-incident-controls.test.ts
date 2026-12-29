import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordFilters } from "../src/app/dashboard/equipment/record-filters";
import { EditRecord } from "../src/app/dashboard/equipment/record-table";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构事件查询先列全部条件，末尾搜索仍关联关键字表单", () => {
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
          foundFrom: filled ? "2026-11-01" : "",
          foundTo: filled ? "2026-11-30" : "",
          allMonths: filled,
        },
        filter: () => undefined,
        filtering: filled,
        byDiscovery: filled,
        clearDiscovery: () => undefined,
        search: () => undefined,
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
    assert.match(text, /关键字事故类别（自述）全部事故类别（自述）发现起始日期发现结束日期不限发生月/);
    const formId = html.match(/<form id="([^"]+)"/)?.[1];
    assert.ok(formId && html.includes(`form="${formId}" type="submit"`));
    assert.match(html, /type="search".*<\/form>.*type="date".*type="date".*type="checkbox".*搜索.*重置/);
    if (filled) {
      assert.match(html, /value="虚构标牌".*value="2026-11-01".*value="2026-11-30".*清除发现日期.*搜索.*重置/);
    }
  }
});

test("虚构事件修改按钮在未选和单选时分别显示禁用和可用", () => {
  for (const id of [undefined, "demo-event"]) {
    const html = renderToStaticMarkup(createElement(EditRecord, { id, open: () => undefined }));
    assert.match(html, /修改<\/button>/);
    assert.equal(html.includes('disabled=""'), id === undefined);
  }
});
