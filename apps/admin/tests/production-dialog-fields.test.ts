import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { draft, ItemEditor } from "../src/app/dashboard/production/plan-editor";
import { ArchiveConfirmation } from "../src/app/dashboard/production/task-dialog";
import assert from "node:assert/strict";
import test from "node:test";

test("新增执行项初始不报错，已有整数项的上下限带独立标签并保留零", () => {
  const render = (row: ReturnType<typeof draft>) =>
    renderToStaticMarkup(createElement(ItemEditor, { row, position: 1, change: () => undefined, disabled: false }));

  const empty = render(draft({ id: "sample-text", label: "", type: "text" }));
  assert.match(empty, /aria-label="第 1 个执行项名称"/);
  assert.doesNotMatch(empty, /请填写执行项名称|text-destructive|role="alert"|aria-invalid="true"/);

  const numeric = render(draft({ id: "sample-count", label: "虚构示例次数", type: "integer", min: 0, max: 15 }));
  assert.match(numeric, /<label[^>]*>下限<input[^>]*aria-label="第 1 个执行项下限"[^>]*value="0"/);
  assert.match(numeric, /<label[^>]*>上限<input[^>]*aria-label="第 1 个执行项上限"[^>]*value="15"/);
});

test("单条生产任务归档提示可接收焦点，先列取消再列确认", () => {
  const html = renderToStaticMarkup(
    createElement(ArchiveConfirmation, { disabled: false, cancel: () => undefined, archive: () => undefined }),
  );
  assert.match(html, /<p(?=[^>]*tabindex="-1")(?=[^>]*role="alert")[^>]*>归档后不能再退回。/);
  assert.deepEqual(
    Array.from(html.matchAll(/<button[^>]*type="button"[^>]*>([^<]+)<\/button>/g), ([, label]) => label),
    ["取消归档", "确认归档"],
  );
  assert.doesNotMatch(html, /autofocus/i);
});
