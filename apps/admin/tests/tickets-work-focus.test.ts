import type { Ticket } from "../src/app/dashboard/tickets/archive-filters";
import { archiveView } from "../src/app/dashboard/tickets/archive-list";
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
