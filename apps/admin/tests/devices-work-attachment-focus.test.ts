import { resumeAttachmentFocus } from "../src/app/dashboard/devices/register-attachments";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构台账资料选后定位取消选择，继续编辑留在原按钮，放弃后回到文件框", () => {
  const body = {};
  const dialog = {};
  const doc = { body, activeElement: body };
  function control() {
    return {
      ownerDocument: doc,
      isConnected: true,
      closest: (selector: string) => (selector === '[role="dialog"]' ? dialog : null),
      focus() {
        doc.activeElement = this;
      },
    } as unknown as HTMLElement;
  }
  const cancel = control();
  const picker = control();
  const request = { current: true };
  resumeAttachmentFocus(request, false, cancel);
  assert.equal(doc.activeElement, cancel);

  request.current = true;
  doc.activeElement = dialog;
  resumeAttachmentFocus(request, true, cancel);
  assert.equal(doc.activeElement, dialog);
  resumeAttachmentFocus(request, false, cancel);
  assert.equal(doc.activeElement, cancel);

  request.current = true;
  doc.activeElement = body;
  resumeAttachmentFocus(request, false, picker);
  assert.equal(doc.activeElement, picker);
  assert.equal(request.current, false);

  const close = control();
  close.focus();
  request.current = true;
  resumeAttachmentFocus(request, false, cancel);
  assert.equal(doc.activeElement, close);
  assert.equal(request.current, false);
});
