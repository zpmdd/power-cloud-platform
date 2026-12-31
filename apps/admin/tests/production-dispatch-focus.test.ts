import { removeDispatchDate } from "../src/app/dashboard/production/dispatch-dialog";
import type { Plan } from "../src/app/dashboard/production/production";
import assert from "node:assert/strict";
import test from "node:test";

const plan: Plan = {
  id: "sample-a",
  stationId: "sample",
  name: "虚构维护方案",
  title: "虚构检查",
  category: "维护",
  cycle: "月",
  months: [6],
  version: 1,
  items: [{ id: "sample-item", label: "虚构记录", type: "text" }],
};
const dates = { startDate: "2032-06-01", endDate: "2032-06-02" };
const first = { key: 0, plan, checked: true, dates };
const second = { ...first, key: 1, plan: { ...plan, id: "sample-b" } };

function formWithSource(source: typeof first) {
  const doc = { activeElement: {} };
  const visible: string[] = [];
  const control = (name: string) => ({
    ownerDocument: doc,
    focus() {
      doc.activeElement = this;
    },
    scrollIntoView(options: ScrollIntoViewOptions) {
      assert.deepEqual(options, { block: "nearest", inline: "nearest" });
      visible.push(name);
    },
  });
  const add = source.checked ? control("另加日期") : null;
  const select = control("选择原行");
  const form = {
    querySelector(selector: string) {
      assert.equal(selector, `[data-dispatch-row="${source.key}"]`);
      return {
        querySelector(field: string) {
          if (field === "button:enabled") return add;
          assert.equal(field, 'input[type="checkbox"]:enabled');
          return select;
        },
      };
    },
  } as unknown as HTMLFormElement;
  return { form, visible };
}

test("移除首项的一个追加日期，回到原行另加日期，保留其余日期及同名方案", () => {
  const older = { ...first, key: 2, extraFor: 0 };
  const newer = { ...older, key: 3, dates: { startDate: "2032-06-05", endDate: "2032-06-06" } };
  const { form, visible } = formWithSource(first);
  assert.deepEqual(removeDispatchDate([first, newer, older, second], older, form), [first, newer, second]);
  assert.deepEqual(visible, ["另加日期"]);
});

test("前行插入日期使行号改变，移除时回到已取消勾选的所属行选择框", () => {
  const extra = { ...second, key: 2, extraFor: 1 };
  const unchecked = { ...second, checked: false };
  const previous = { ...first, key: 3, extraFor: 0 };
  const { form, visible } = formWithSource(unchecked);
  assert.deepEqual(removeDispatchDate([first, previous, unchecked, extra], extra, form), [first, previous, unchecked]);
  assert.deepEqual(visible, ["选择原行"]);
});
