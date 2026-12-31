import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { draft, focusRemainingItem, ItemEditor } from "../src/app/dashboard/production/plan-editor";
import { RequestNote } from "../src/app/dashboard/production/request-dialog";
import { ArchiveConfirmation, ExecutionItems } from "../src/app/dashboard/production/task-dialog";
import { rescheduleHint, TaskSummary } from "../src/app/dashboard/production/task-operations";
import assert from "node:assert/strict";
import test from "node:test";

test("新增执行项初始不报错，已有整数项的上下限带独立标签并保留零", () => {
  const render = (row: ReturnType<typeof draft>) =>
    renderToStaticMarkup(createElement(ItemEditor, { row, position: 1, change: () => undefined, disabled: false }));

  const empty = render(draft({ id: "sample-text", label: "", type: "text" }));
  assert.match(empty, /<input(?=[^>]*data-item-name)(?=[^>]*aria-label="第 1 个执行项名称")/);
  assert.doesNotMatch(empty, /请填写执行项名称|text-destructive|role="alert"|aria-invalid="true"/);

  const numeric = render(draft({ id: "sample-count", label: "虚构示例次数", type: "integer", min: 0, max: 15 }));
  assert.match(numeric, /<label[^>]*>下限<input[^>]*aria-label="第 1 个执行项下限"[^>]*value="0"/);
  assert.match(numeric, /<label[^>]*>上限<input[^>]*aria-label="第 1 个执行项上限"[^>]*value="15"/);
});

test("移除虚构执行项后接续本组邻行名称，最后一项附加内容移除后回到新增按钮", () => {
  const frames: FrameRequestCallback[] = [];
  const doc = {
    activeElement: {},
    defaultView: { requestAnimationFrame: (frame: FrameRequestCallback) => frames.push(frame) },
  };
  const visible: string[] = [];
  const control = (label: string) => ({
    ownerDocument: doc,
    focus() {
      doc.activeElement = this;
    },
    scrollIntoView() {
      visible.push(label);
    },
  });
  const previous = control("上行名称");
  const next = control("下行名称");
  const add = control("新增执行项") as unknown as HTMLButtonElement;
  const sibling = (input?: object) => ({
    querySelector: (selector: string) => (selector === "input[data-item-name]:enabled" ? input : null),
  });
  function removeButton(before?: object, after?: object) {
    const row = { previousElementSibling: sibling(before), nextElementSibling: sibling(after) };
    return { closest: (selector: string) => (selector === "fieldset" ? row : null) } as unknown as HTMLButtonElement;
  }
  focusRemainingItem(removeButton(previous, next));
  assert.equal(doc.activeElement, next);
  frames.shift()?.(0);

  focusRemainingItem(removeButton(previous));
  assert.equal(doc.activeElement, previous);
  next.focus();
  frames.shift()?.(0);
  assert.equal(doc.activeElement, next);

  focusRemainingItem(removeButton(), add);
  assert.equal(doc.activeElement, add);
  frames.shift()?.(0);
  assert.deepEqual(visible, ["下行名称", "新增执行项"]);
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

test("单张预审核对时意见原文只读并保留键盘入口", () => {
  const note = "虚构样例意见\n第二行";
  const html = renderToStaticMarkup(
    createElement(RequestNote, { confirm: true, locked: false, note, change: () => undefined }),
  );
  assert.match(html, /<label[^>]*for="proposal-note"[^>]*>预审意见（退回必填）/);
  assert.match(html, /<textarea(?=[^>]*id="proposal-note")(?=[^>]*readonly="")[^>]*>/i);
  assert.doesNotMatch(html, /<textarea[^>]*\s(?:disabled=|tabindex="-1")/i);
  assert.ok(html.includes(note));
});

test("生产工单摘要按短号、日期和项目部分组，长名称可单独折行", () => {
  const task = {
    id: "sample-1234567890",
    startDate: "2027-03-31",
    endDate: "2027-04-01",
    project: "虚构示例项目部  设备资料整理小组",
  };
  const html = renderToStaticMarkup(createElement(TaskSummary, { task }));
  assert.match(html, /<span class="whitespace-nowrap">工单 #1234567890<\/span>/);
  assert.match(html, /<time[^>]*whitespace-nowrap[^>]*>2027-03-31<\/time>/);
  assert.match(html, /<span class="whitespace-nowrap">至 <time[^>]*>2027-04-01<\/time><\/span>/);
  assert.match(html, /<span class="whitespace-nowrap">项目部<\/span>/);
  assert.ok(html.includes(`class="wrap-anywhere whitespace-pre-wrap">${task.project}</span>`));
});

test("生产调期首次打开无提示，先填原因后提示更改日期", () => {
  const reason = "虚构计划调整";
  assert.equal(rescheduleHint(true, ""), "");
  assert.equal(rescheduleHint(true, reason), "请更改开始或结束日期。");
  assert.equal(rescheduleHint(false, reason), "保存后保留原日期和调整原因。");
});

test("生产执行项在组名标一次必填，保留单项文本和多项中的零值", () => {
  const item = { type: "text" as const, id: "summary", label: "虚构记录" };
  const fields = { input: { summary: "虚构内容", count: "0" }, disabled: false, change: () => undefined };
  const single = renderToStaticMarkup(createElement(ExecutionItems, { ...fields, items: [item] }));
  assert.match(single, /执行项（必填）/);
  assert.equal(single.match(/<textarea/g)?.length, 1);
  assert.match(single, /虚构内容/);
  const multiple = renderToStaticMarkup(
    createElement(ExecutionItems, {
      ...fields,
      items: [item, { type: "integer", id: "count", label: "虚构次数", min: 0, max: 10 }],
    }),
  );
  assert.match(multiple, /<legend[^>]*>执行项（全部必填）<\/legend>/);
  assert.equal(multiple.match(/必填/g)?.length, 1);
  assert.match(multiple, /<input[^>]*value="0"/);
});
