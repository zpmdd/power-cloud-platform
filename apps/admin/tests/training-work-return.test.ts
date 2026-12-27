import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { RecordViewButton } from "../src/app/dashboard/training/records";
import { returnTrainingFocus } from "../src/app/dashboard/training/return-focus";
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
