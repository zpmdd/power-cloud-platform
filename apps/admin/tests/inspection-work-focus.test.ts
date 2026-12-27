import { focusWorkEntry } from "../src/app/dashboard/tasks/_components/work-list";
import assert from "node:assert/strict";
import test from "node:test";

test("同一虚构巡检单分别由行尾查看和任务名称打开，关闭只读详情回到各自入口", () => {
  const id = "sample-inspection";
  const focused: string[] = [];
  const body = {};
  function button(label: string) {
    return {
      dataset: { task: id },
      isConnected: true,
      ownerDocument: { body, activeElement: body },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(label);
      },
    } as unknown as HTMLButtonElement;
  }
  const title = button("虚构巡检任务");
  const view = button("查看");
  const list = {
    closest: () => null,
    contains: (entry: HTMLButtonElement) => entry === title || entry === view,
    querySelector: () => title,
  } as unknown as HTMLElement;
  focusWorkEntry(list, id, view);
  focusWorkEntry(list, id, title);
  assert.deepEqual(focused, ["查看", "虚构巡检任务"]);
});
