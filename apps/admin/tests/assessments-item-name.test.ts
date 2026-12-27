import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordDetails } from "../src/app/dashboard/assessments/assessment-dialog";
import type { Assessment, Original } from "../src/app/dashboard/assessments/assessments";
import { GroupItem } from "../src/app/dashboard/assessments/group-detail";
import { assessmentGroups } from "../src/app/dashboard/assessments/group-rows";
import { originalForService, validOriginal } from "../src/app/dashboard/assessments/original";
import { OriginalFields } from "../src/app/dashboard/assessments/original-fields";
import assert from "node:assert/strict";
import test from "node:test";

const site = { id: "sample", name: "虚构站", capacityMW: 1 };
const original = { reference: "虚构单", unit: "分", value: "1.2000", amountYuan: "3.4000" };
const attachment = {
  name: "虚构图.png",
  dataUrl:
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQLNkLAAH0AUtDk1unAAAAAElFTkSuQmCC",
};
const entry: Assessment = {
  stationId: site.id,
  month: "2032-04",
  id: "sample-row",
  itemId: "sample-item",
  itemName: "虚构台账分类",
  kind: "penalty",
  value: 2,
  unit: "次",
  amountFen: 123,
  status: "pending",
  version: 1,
  registeredAt: "2032-04-01",
  hasSupplement: true,
};

test("虚构原单按支持能力显示可选项目名，旧版仍填写原单数值", () => {
  function fields(data: Original, allowItemName: boolean) {
    assert.ok(validOriginal(data));
    return renderToStaticMarkup(
      createElement(OriginalFields, { data, allowItemName, disabled: false, change: () => undefined }),
    );
  }
  const itemName = "虚构  项目甲";
  const draft = { ...original, itemName };
  const current = fields(originalForService(draft, true), true);
  assert.match(current, /原单项目名称（选填）/);
  assert.ok(current.includes(`value="${itemName}"`));
  const unnamed = originalForService(draft, false);
  assert.deepEqual(unnamed, original);
  const previous = fields(unnamed, false);
  assert.match(previous, /原单考核值/);
  assert.doesNotMatch(previous, /原单项目名称/);
});

test("同组五笔虚构原文及一笔无名旧记录逐行显示，整数台账仍取本笔分类", () => {
  const names = ["虚构  甲", "虚构乙", "虚构丙", "虚构丁", "虚构戊", undefined];
  const rows = names.map(
    (itemName, i): Assessment => ({
      ...entry,
      id: String(i),
      kind: i === 4 ? "reward" : "penalty",
      original: itemName ? { ...original, itemName } : original,
    }),
  );
  for (const source of ["original", "ledger"]) {
    const groups = assessmentGroups(site, rows, source);
    assert.equal(groups.length, 1);
    const [group] = groups;
    assert.equal(group.items.length, rows.length);
    for (const [i, row] of group.items.entries()) {
      const expected = source === "original" ? (names[i] ?? row.itemName) : row.itemName;
      const image = { ...attachment, name: `虚构图${row.id}.png` };
      const html = renderToStaticMarkup(
        createElement(GroupItem, {
          row,
          original: group.original,
          allowItemName: true,
          material: { attachment: image },
          view: () => undefined,
        }),
      );
      assert.ok(html.includes(`>${expected}</button>`));
      assert.ok(html.includes(`title="${expected} · ${image.name}"`));
      assert.ok(html.includes(i === 4 ? "奖励" : "惩罚"));
      assert.ok(html.includes(source === "original" ? original.amountYuan : "1.23"));
    }
  }
});

test("单笔虚构明细同时列出台账分类和原单名称，原单附件标题沿用本笔原文", () => {
  const itemName = "虚构条目  甲";
  const supplement = { original: { ...original, itemName }, attachment };
  const record = { ...entry, notice: "虚构", history: [], supplement };
  const html = renderToStaticMarkup(createElement(RecordDetails, { record, originalView: true, allowItemName: true }));
  assert.ok(html.includes("台账考核项") && html.includes(entry.itemName));
  assert.ok(html.includes(`原单项目名称　${itemName}`));
  assert.ok(html.includes(`title="${itemName} · ${attachment.name}"`));
});
