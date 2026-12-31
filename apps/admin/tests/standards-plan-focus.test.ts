import { focusReferenceControls, planReturnFocus } from "../src/app/dashboard/standards/plan-editor";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构方案增选和移除后可继续选择，候选用尽后可恢复原绑定或填写说明", () => {
  const body = {};
  const dialog = {};
  const doc = { body, activeElement: body };
  function control() {
    return {
      focus() {
        doc.activeElement = this;
      },
    };
  }
  const add = control();
  const restore = control();
  const reason = control();
  const controls = new Map([
    ['[role="combobox"]', add],
    ["[data-restore-standard]", restore],
  ]);
  const form = { querySelector: (selector: string) => (selector === '[name="reason"]' ? reason : null) };
  const group = {
    ownerDocument: doc,
    closest: (selector: string) => (selector === "form" ? form : dialog),
    querySelector: (selector: string) => controls.get(selector),
  } as unknown as HTMLElement;

  focusReferenceControls(group);
  assert.equal(doc.activeElement, add);
  controls.delete('[role="combobox"]');
  doc.activeElement = dialog;
  focusReferenceControls(group);
  assert.equal(doc.activeElement, restore);
  controls.clear();
  doc.activeElement = body;
  focusReferenceControls(group);
  assert.equal(doc.activeElement, reason);
  controls.set('[role="combobox"]', add);
  focusReferenceControls(group);
  assert.equal(doc.activeElement, reason);
  doc.activeElement = body;
  focusReferenceControls(group);
  assert.equal(doc.activeElement, add);
});

test("虚构方案取消回原按钮，保存重建目录时回到新入口，用户另选焦点时保留", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const original = {
    ownerDocument: doc,
    isConnected: true,
    closest: () => null,
    focus() {
      doc.activeElement = this;
    },
  };
  const trigger = original as unknown as HTMLButtonElement;
  const createButton = { current: trigger };
  const close = planReturnFocus(trigger, createButton);
  close(new Event("close"));
  assert.equal(doc.activeElement, original);
  createButton.current = { ...original } as unknown as HTMLButtonElement;
  original.isConnected = false;
  doc.activeElement = body;
  close(new Event("close"));
  assert.equal(doc.activeElement, createButton.current);
  const search = {};
  doc.activeElement = search;
  close(new Event("close"));
  assert.equal(doc.activeElement, search);
});
