import { toolView } from "../src/app/dashboard/equipment/record-table";
import assert from "node:assert/strict";
import test from "node:test";

test("依次查看两件虚构工器具，关闭时分别聚焦各自的查看按钮且不滚动", () => {
  const focused: string[] = [];
  const body = {};
  for (const id of ["demo-a", "demo-b"]) {
    const button = {
      isConnected: true,
      ownerDocument: { body, activeElement: body },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        focused.push(id);
      },
    } as unknown as HTMLButtonElement;
    const view = toolView(id, button);
    assert.equal(view.id, id);
    const event = new Event("closeAutoFocus", { cancelable: true });
    view.onCloseAutoFocus(event);
    assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(focused, ["demo-a", "demo-b"]);
});
