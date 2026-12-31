import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordViewButton } from "../src/app/dashboard/training/records";
import {
  resumeOriginalFocus,
  resumeTrainingEdit,
  returnTrainingFocus,
} from "../src/app/dashboard/training/return-focus";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构培训列表行保留常显查看文字，由同一个按钮触发浮签", () => {
  const html = renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(RecordViewButton, { onClick: () => undefined })),
  );
  assert.equal(html.match(/<button\b/g)?.length, 1);
  assert.match(html, /<button\b[^>]*data-slot="tooltip-trigger"[^>]*>.*查看<\/button>/);
  assert.doesNotMatch(html, /\stitle=/);
});

test("虚构培训逐层返回原件预览和原行查看，再从下一行返回，均保留滚动位置", () => {
  const calls: string[] = [];
  const body = {};
  function button(label: string) {
    return {
      ownerDocument: { body, activeElement: body },
      isConnected: true,
      closest: () => null,
      focus(options: FocusOptions) {
        assert.deepEqual(options, { preventScroll: true });
        calls.push(label);
      },
    } as unknown as HTMLButtonElement;
  }
  const detail = { current: button("虚构培训甲 · 查看") };
  const preview = { current: button("虚构培训甲 · PDF 原件预览") };
  returnTrainingFocus(preview);
  assert.equal(preview.current, null);
  returnTrainingFocus(detail);
  assert.equal(detail.current, null);
  detail.current = button("虚构培训乙 · 查看");
  returnTrainingFocus(detail);
  assert.deepEqual(calls, ["虚构培训甲 · PDF 原件预览", "虚构培训甲 · 查看", "虚构培训乙 · 查看"]);
});

function trainingControls() {
  const body = {};
  const dialog = {};
  const doc = { body, activeElement: body };
  function button(isConnected = true) {
    return {
      ownerDocument: doc,
      isConnected,
      closest: (selector: string) => (selector === '[role="dialog"]' ? dialog : null),
      focus() {
        doc.activeElement = this;
      },
    } as unknown as HTMLButtonElement;
  }
  return { doc, dialog, button };
}

test("虚构原件选满后可核对，核对与返回修改相互续接，保留用户另选的焦点", () => {
  const { doc, dialog, button } = trainingControls();
  const pick = button();
  const review = button();
  const back = button();
  resumeOriginalFocus(pick, review);
  assert.equal(doc.activeElement, pick);
  pick.disabled = true;
  doc.activeElement = doc.body;
  resumeOriginalFocus(pick, review);
  assert.equal(doc.activeElement, review);
  doc.activeElement = dialog;
  resumeOriginalFocus(button(false), back);
  assert.equal(doc.activeElement, back);
  doc.activeElement = doc.body;
  resumeOriginalFocus(button(false), review);
  assert.equal(doc.activeElement, review);
  const close = button();
  close.focus();
  resumeOriginalFocus(button(false), review);
  assert.equal(doc.activeElement, close);
});

test("虚构培训重读后按原号回到修改，只读行回查看，原记录不在当前页时回新增培训", () => {
  const { doc, button } = trainingControls();
  const create = button();
  const edit = button();
  const view = button();
  const actions = new Map([
    ["[data-training-edit]", edit],
    ["[data-training-view]", view],
  ]);
  const rows = [
    { dataset: { trainingId: "demo-a" }, querySelector: () => button() },
    { dataset: { trainingId: "demo-b" }, querySelector: (selector: string) => actions.get(selector) },
  ];
  const list = {
    querySelectorAll: () => rows,
    querySelector: (selector: string) => (selector === "[data-training-new]" ? create : null),
  } as unknown as HTMLElement;
  resumeTrainingEdit(list, "demo-b");
  assert.equal(doc.activeElement, edit);
  actions.delete("[data-training-edit]");
  doc.activeElement = doc.body;
  resumeTrainingEdit(list, "demo-b");
  assert.equal(doc.activeElement, view);
  rows.pop();
  doc.activeElement = doc.body;
  resumeTrainingEdit(list, "demo-b");
  assert.equal(doc.activeElement, create);
});
