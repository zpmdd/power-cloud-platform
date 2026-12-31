import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { restoreDiscardFocus, resumeProgressFocus } from "../src/app/dashboard/defects/defect-detail";
import { DefectPhotoPicker, resumePhotoFocus } from "../src/app/dashboard/defects/defect-photos";
import { maxPhotos } from "../src/app/dashboard/tasks/_components/photo-files";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构附图未满时保留重新确认入口，满额时末张临时图可移除", () => {
  const photos = Array.from({ length: maxPhotos }, (_, index) => ({
    name: `虚构样例-${index + 1}.png`,
    dataUrl: "data:image/png;base64,AQIDBA==",
  }));
  function render(count: number) {
    const noop = () => assert.fail("仅静态展示");
    return renderToStaticMarkup(
      createElement(DefectPhotoPicker, {
        photos: photos.slice(0, count),
        disabled: false,
        onChange: noop,
        onPreparing: noop,
      }),
    );
  }
  const full = render(maxPhotos);
  assert.match(full, /选填/);
  assert.ok(full.includes(`aria-label="移除 虚构样例-${maxPhotos}.png"`));
  assert.doesNotMatch(full, /type="checkbox"|添加虚构示例图/);
  const ready = render(maxPhotos - 1);
  assert.match(ready, /type="checkbox"/);
  assert.doesNotMatch(ready, /checked=""/);
  assert.match(ready, /我确认仅添加虚构样例图片/);
  assert.match(ready, /<button[^>]*disabled=""[^>]*>.*添加虚构示例图/);
});

function focusControls() {
  const body = {};
  const doc = { body, activeElement: body };
  function control() {
    return {
      ownerDocument: doc,
      isConnected: true,
      closest: () => null,
      focus() {
        doc.activeElement = this;
      },
    };
  }
  return { body, doc, control };
}

test("虚构进展附图增删后只接回本区丢失的焦点，不打断结果填写", () => {
  const { body, doc, control } = focusControls();
  const confirm = control();
  const remove = control();
  const result = control();
  const entries = new Map([
    ['input[type="checkbox"]', confirm],
    ["li:last-child button", remove],
  ]);
  const picker = { querySelector: (selector: string) => entries.get(selector) } as unknown as HTMLElement;
  resumePhotoFocus(picker);
  assert.equal(doc.activeElement, confirm);
  entries.delete('input[type="checkbox"]');
  doc.activeElement = body;
  resumePhotoFocus(picker);
  assert.equal(doc.activeElement, remove);
  entries.set('input[type="checkbox"]', confirm);
  result.focus();
  resumePhotoFocus(picker);
  assert.equal(doc.activeElement, result);
});

test("虚构消缺单初次显示不抢焦，主动展开进展与空白取消各接焦一次", () => {
  const { body, doc, control } = focusControls();
  const record = control() as unknown as HTMLButtonElement;
  const field = control() as unknown as HTMLTextAreaElement;
  const request = { current: false };
  resumeProgressFocus(request, false, null, record);
  assert.equal(doc.activeElement, body);
  request.current = true;
  resumeProgressFocus(request, true, field, null);
  assert.equal(doc.activeElement, field);
  assert.equal(request.current, false);
  doc.activeElement = body;
  request.current = true;
  resumeProgressFocus(request, false, null, record);
  assert.equal(doc.activeElement, record);
  assert.equal(request.current, false);
});

test("虚构消缺单取消放弃回到原按钮，放弃选图草稿或本次进展后回到对应控件", () => {
  const { body, doc, control } = focusControls();
  const opener = control() as unknown as HTMLButtonElement;
  const note = control() as unknown as HTMLTextAreaElement;
  const progress = control() as unknown as HTMLButtonElement;
  for (const [target, expected] of [
    [opener, opener],
    ["all", note],
    ["progress", progress],
  ] as const) {
    doc.activeElement = body;
    const event = new Event("closeAutoFocus", { cancelable: true });
    restoreDiscardFocus(event, target, note, progress);
    assert.equal(doc.activeElement, expected);
    assert.ok(event.defaultPrevented);
  }
});
