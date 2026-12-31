import { focusPreviewAfterSelection } from "../src/app/dashboard/devices/register-import";
import assert from "node:assert/strict";
import test from "node:test";

function selectedSample() {
  let pending: FrameRequestCallback | undefined;
  const body = {};
  const doc = {
    body,
    activeElement: body,
    defaultView: {
      requestAnimationFrame(callback: FrameRequestCallback) {
        pending = callback;
        return 1;
      },
      cancelAnimationFrame() {
        pending = undefined;
      },
    },
  };
  const picker = {
    blur() {
      doc.activeElement = body;
    },
  };
  const dialog = { querySelector: (selector: string) => (selector === "#register-sample:disabled" ? picker : null) };
  const preview = {
    isConnected: true,
    ownerDocument: doc,
    closest: (selector: string) => (selector === '[role="dialog"]' ? dialog : null),
    focus() {
      doc.activeElement = this;
    },
  } as unknown as HTMLButtonElement;
  doc.activeElement = picker;
  const cleanup = focusPreviewAfterSelection(preview);
  return { doc, picker, preview, cleanup, nextFrame: () => pending?.(16) };
}

test("虚构样表选定后，文件框在提交更新后失焦或仍待失焦，下一帧均接到开始预检", () => {
  for (const released of [true, false]) {
    const { doc, picker, preview, nextFrame } = selectedSample();
    assert.equal(doc.activeElement, picker);
    if (released) picker.blur();
    nextFrame();
    assert.equal(doc.activeElement, preview);
  }
});

test("选完虚构样表已转到填写规则时保留焦点，重选后不再接续旧按钮", () => {
  const first = selectedSample();
  const rules = { label: "文件限制与填写规则" };
  first.doc.activeElement = rules;
  first.nextFrame();
  assert.equal(first.doc.activeElement, rules);

  const second = selectedSample();
  second.picker.blur();
  second.cleanup?.();
  second.nextFrame();
  assert.equal(second.doc.activeElement, second.doc.body);
});
