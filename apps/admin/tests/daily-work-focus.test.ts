import { focusSavedDay } from "../src/app/dashboard/daily/daily-work";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构合并日报重读回同日入口，跨页回新增，已有其他焦点时保持原位", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const revealed: string[] = [];
  function button(dailyEdit?: string) {
    return {
      dataset: { dailyEdit },
      ownerDocument: doc,
      isConnected: true,
      closest: () => null,
      focus() {
        doc.activeElement = this;
      },
      scrollIntoView() {
        revealed.push(dailyEdit ?? "新增");
      },
    } as unknown as HTMLButtonElement;
  }

  const add = button();
  const today = button("2032-04-02");
  const other = button("2032-04-03");
  focusSavedDay("2032-04-02", [other, today], add);
  assert.equal(doc.activeElement, today);

  doc.activeElement = body;
  focusSavedDay("2032-04-02", [other], add);
  assert.equal(doc.activeElement, add);

  doc.activeElement = other;
  focusSavedDay("2032-04-02", [other, today], add);
  assert.equal(doc.activeElement, other);
  assert.deepEqual(revealed, ["2032-04-02", "新增"]);
});
