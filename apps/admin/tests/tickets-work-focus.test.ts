import type { Ticket } from "../src/app/dashboard/tickets/archive-filters";
import { archiveView, resumeArchiveTurn } from "../src/app/dashboard/tickets/archive-list";
import { readerStepFocus } from "../src/app/dashboard/tickets/attachment-preview";
import { restoreRegistrationFocus } from "../src/app/dashboard/tickets/registration-dialog";
import assert from "node:assert/strict";
import test from "node:test";

test("同一份虚构档案从行内、查看所选和回看打开，各自返回原按钮且不滚动列表", () => {
  const ticket: Ticket = {
    id: "demo-work",
    stationId: "demo",
    title: "虚构工作票",
    type: "work",
    archivedOn: "2026-11-20",
  };
  const selected = [{ ...ticket, id: "demo-other" }, ticket];
  const focused: string[] = [];
  const body = {};
  function open(label: string, items: Ticket[]) {
    const trigger = {
      isConnected: true,
      ownerDocument: { body, activeElement: body },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(label);
      },
    } as unknown as HTMLButtonElement;
    return archiveView(items, trigger);
  }

  const row = open("行内查看", [ticket]);
  const group = open("查看所选", selected);
  const recent = open("回看", [group.items[1]]);
  assert.equal(group.items, selected);
  for (const view of [row, group, recent]) {
    assert.equal(view.items.at(-1), ticket);
    const event = new Event("closeAutoFocus", { cancelable: true });
    view.onCloseAutoFocus(event);
    assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(focused, ["行内查看", "查看所选", "回看"]);
});

function ticketControls() {
  const body = {};
  const doc = { body, activeElement: body };
  const scrolled: string[] = [];
  function button(label: string, connected = true) {
    return {
      isConnected: connected,
      disabled: false,
      ownerDocument: doc,
      closest: () => null,
      focus() {
        doc.activeElement = this;
      },
      scrollIntoView() {
        scrolled.push(label);
      },
    } as unknown as HTMLButtonElement;
  }
  return { button, doc, scrolled };
}

test("逐条查看虚构档案到末条和首条接续反向按钮，中间条和已移开的焦点不变", () => {
  const { button, doc } = ticketControls();
  const previous = button("上一条");
  const next = button("下一条");
  next.focus();
  resumeArchiveTurn(next, previous);
  assert.equal(doc.activeElement, next);

  next.disabled = true;
  doc.activeElement = doc.body;
  resumeArchiveTurn(next, previous);
  assert.equal(doc.activeElement, previous);
  previous.disabled = true;
  next.disabled = false;
  resumeArchiveTurn(previous, next);
  assert.equal(doc.activeElement, next);

  const close = button("关闭");
  close.focus();
  resumeArchiveTurn(previous, next);
  assert.equal(doc.activeElement, close);
});

test("虚构登记关闭优先回原入口，核实升版重建工具栏后回按登记号查看", () => {
  const { button, doc, scrolled } = ticketControls();
  const add = button("新增");
  const oldEdit = button("修改", false);
  const saved = button("按登记号查看");
  const close = () => new Event("closeAutoFocus", { cancelable: true });
  restoreRegistrationFocus(add, saved, close());
  assert.equal(doc.activeElement, add);
  restoreRegistrationFocus(oldEdit, saved, close());
  assert.equal(doc.activeElement, add);
  doc.activeElement = doc.body;
  restoreRegistrationFocus(oldEdit, saved, close());
  assert.equal(doc.activeElement, saved);
  assert.deepEqual(scrolled, ["按登记号查看"]);
});

test("虚构两页 PDF 翻页与缩放各自只在首尾接续可用方向", () => {
  const { button, doc } = ticketControls();
  for (const [source, opposite] of [
    [button("下一页"), button("上一页")],
    [button("上一页"), button("下一页")],
    [button("放大 PDF"), button("缩小 PDF")],
    [button("缩小 PDF"), button("放大 PDF")],
  ]) {
    source.focus();
    readerStepFocus(source, opposite)?.();
    assert.equal(doc.activeElement, source);
    const resume = readerStepFocus(source, opposite);
    source.disabled = true;
    doc.activeElement = doc.body;
    resume?.();
    assert.equal(doc.activeElement, opposite);
  }

  const next = button("下一页");
  const text = button("查看文字");
  next.focus();
  const resume = readerStepFocus(next, button("上一页"));
  text.focus();
  next.disabled = true;
  resume?.();
  assert.equal(doc.activeElement, text);
});
