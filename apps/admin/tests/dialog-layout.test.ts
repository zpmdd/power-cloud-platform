import { positionDialogFooter, restoreDialogFocus } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test from "node:test";

test("操作栏按窗口与换行后的高度留出滚动位置，窄矮窗口可滚至完整操作栏", (t) => {
  const original = globalThis.ResizeObserver;
  t.after(() => {
    if (original) globalThis.ResizeObserver = original;
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  });
  let resize: () => void = () => assert.fail("尚未监听窗口变化");
  const observe = t.mock.fn();
  const disconnect = t.mock.fn();
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      resize = () => callback([], this);
    }
    observe = observe;
    unobserve = t.mock.fn();
    disconnect = disconnect;
  };

  const panel = { clientHeight: 540, style: { scrollPaddingBottom: "" } };
  let pinned = false;
  const footer = {
    offsetHeight: 60,
    closest: () => panel,
    toggleAttribute(_name: string, value: boolean) {
      pinned = value;
    },
  };
  const detach = positionDialogFooter(footer as unknown as HTMLDivElement);
  assert.deepEqual(
    observe.mock.calls.map((call) => call.arguments[0]),
    [panel, footer],
  );
  resize();
  assert.equal(pinned, true);
  assert.equal(panel.style.scrollPaddingBottom, "68px");
  panel.clientHeight = 300;
  footer.offsetHeight = 112;
  resize();
  assert.equal(pinned, false);
  assert.equal(panel.style.scrollPaddingBottom, "");
  panel.clientHeight = 540;
  resize();
  assert.equal(panel.style.scrollPaddingBottom, "120px");
  detach?.();
  assert.equal(disconnect.mock.callCount(), 1);
  assert.equal(panel.style.scrollPaddingBottom, "");
});

test("关闭嵌套预览后回到仍在的原入口，保留用户随后选择的焦点", () => {
  const body = {};
  const doc = { activeElement: body, body };
  const focus = (options: FocusOptions) => {
    assert.equal(options.preventScroll, true);
    doc.activeElement = opener;
  };
  const opener = { ownerDocument: doc, isConnected: true, closest: () => null, focus } as unknown as HTMLElement;
  const event = new Event("close", { cancelable: true });
  restoreDialogFocus(opener, event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(doc.activeElement, opener);
  const next = {};
  doc.activeElement = next;
  restoreDialogFocus(opener);
  assert.equal(doc.activeElement, next);
});
