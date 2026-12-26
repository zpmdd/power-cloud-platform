import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DefectSummary } from "../src/app/dashboard/defects/defect-detail";
import { DefectList } from "../src/app/dashboard/defects/defect-list";
import type { Defect } from "../src/app/dashboard/defects/defects";
import { Choice, withHistory } from "../src/app/dashboard/defects/fields";
import { Statistics } from "../src/app/dashboard/defects/statistics";
import assert from "node:assert/strict";
import test from "node:test";

const item: Defect = {
  stationId: "S1",
  id: "DEMO-01",
  categoryId: null,
  categoryName: "示例异常",
  deviceId: null,
  deviceName: "示例设备",
  deviceType: null,
  location: "",
  description: "虚构历史单",
  level: "general",
  shutdown: false,
  lostKwh: null,
  reportedAt: "2026-10-11T13:00:00+08:00",
  status: "reported",
  version: 1,
  result: "",
};

test("长表只展示所选工单所在页，同前缀单号完整可见，总数保留全部匹配项", () => {
  const records = Array.from({ length: 22 }, (_, i) => ({
    ...item,
    id: `DEMO-S1-ORDER-${String(i + 1).padStart(8, "0")}`,
  }));
  const render = (selected?: Defect, review = false) =>
    renderToStaticMarkup(
      createElement(DefectList, {
        records,
        stationId: item.stationId,
        selected,
        saving: false,
        review,
        linked: true,
        target: null,
        pick: () => assert.fail("仅渲染"),
      }),
    );
  const last = render(records[21]);
  assert.match(last, /站号 S1 · 22 条/);
  assert.match(last, /第 3 \/ 3 页/);
  assert.match(last, /aria-label="缺陷记录分页"/);
  assert.match(last, /#DEMO-S1-ORDER-<wbr\s*\/?>00000021/);
  const text = last.replace(/<wbr\s*\/?>/g, "");
  assert.deepEqual(text.match(/#DEMO-S1-ORDER-\d+/g), ["#DEMO-S1-ORDER-00000021", "#DEMO-S1-ORDER-00000022"]);
  const selected = text.split("</button>").find((button) => button.includes('aria-pressed="true"'));
  assert.ok(selected?.includes("#DEMO-S1-ORDER-00000022"));
  const missing = render();
  assert.equal(missing.match(/aria-pressed="false"/g)?.length, 10);
  assert.doesNotMatch(missing, /aria-pressed="true"/);
  assert.match(render(records[10], true), /aria-label="待审核缺陷分页"[\s\S]*第 2 \/ 3 页/);
});

test("缺失和纯空白分组均不可点，真实的同名类型仍可筛选", () => {
  const name = "未记录（仅统计）";
  const old = { ...item, id: "DEMO-02", deviceType: name };
  Reflect.set(old, "status", null);
  const html = renderToStaticMarkup(
    createElement(Statistics, {
      stats: {
        stationId: "S1",
        total: 2,
        open: 2,
        byStatus: { reported: 1, submitted: 0, returned: 0, archived: 0 },
        byDeviceType: { "": 1, [name]: 1 },
        byCategory: { "   ": 2 },
        byDevice: { "　": 2 },
      },
      categories: [],
      records: [item, old],
      filters: { deviceType: "", categoryId: "", deviceId: "", status: "", elapsed: "", shutdown: "", recovery: "" },
      expanded: true,
      emptyMessage: "",
      drill: () => assert.fail("仅渲染"),
      onExpand: () => assert.fail("仅渲染"),
    }),
  );
  const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
  assert.match(html, /状态不明 1 条（仅统计）/);
  const disabled = buttons.filter((part) => part.includes(`>${name}<`));
  assert.equal(disabled.length, 3);
  for (const button of disabled) {
    assert.match(button, / disabled=""/);
    assert.match(button, /aria-pressed="false"/);
  }
  const named = buttons.find((part) => part.includes(`>「${name}」<`));
  assert.ok(named);
  assert.doesNotMatch(named, / disabled=""/);
});

test("筛选保留历史原值而不修改当前设备目录", () => {
  const types = [{ id: "逆变器", name: "逆变器" }];
  for (const value of ["未记录（仅统计）", "null", "all", "全部设备类型"]) {
    const options = withHistory(types, value);
    assert.deepEqual(options[1], { id: value, name: `历史值「${value}」` });
    const html = renderToStaticMarkup(
      createElement(Choice, { label: "设备类型", options, value, onChange: () => assert.fail("仅渲染") }),
    );
    assert.ok(html.includes(`title="历史值「${value}」"`));
  }
  assert.equal(types.length, 1);
  assert.equal(withHistory(types, ""), types);
  assert.equal(withHistory(types, "逆变器"), types);
});

test("重开历史原单时明示缺失的类型和设备编号", () => {
  const html = renderToStaticMarkup(createElement(DefectSummary, { item }));
  assert.match(html, /设备类型未记录 · 示例异常/);
  assert.match(html, /示例设备 · 编号未记录/);
  assert.doesNotMatch(html, /null|undefined/);
});
