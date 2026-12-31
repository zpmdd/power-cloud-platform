import { positionDialogFooter, restoreDialogFocus } from "../src/components/ui/dialog";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

function dialogLayout(t: TestContext, top = 16) {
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

  let nextFrame: FrameRequestCallback | undefined;
  const cancel = {};
  const panel = Object.assign(new EventTarget(), {
    clientHeight: 540,
    scrollHeight: 980,
    scrollTop: 0,
    style: { scrollPaddingBottom: "" },
    getBoundingClientRect: () => ({ top, bottom: top + panel.clientHeight }),
    ownerDocument: {
      activeElement: cancel,
      defaultView: {
        getComputedStyle: (element: { overflowY: string }) => ({ overflowY: element.overflowY }),
        requestAnimationFrame(callback: FrameRequestCallback) {
          nextFrame = callback;
          return 1;
        },
        cancelAnimationFrame() {
          nextFrame = undefined;
        },
      },
    },
  });
  const field = {
    localName: "textarea",
    closest: () => panel,
    parentElement: panel,
    getBoundingClientRect: () => ({ top: 635 - panel.scrollTop, bottom: 715 - panel.scrollTop, height: 80 }),
  };
  let pinned = false;
  const footer = {
    offsetHeight: 60,
    closest: () => panel,
    contains: (target: object) => target === cancel,
    hasAttribute: () => pinned,
    getBoundingClientRect: () => ({
      top: top + panel.clientHeight - footer.offsetHeight,
      bottom: top + panel.clientHeight,
    }),
    toggleAttribute(_name: string, value: boolean) {
      pinned = value;
    },
  };
  const detach = positionDialogFooter(footer as unknown as HTMLDivElement);
  function tabTo(target: object, shiftKey = false) {
    panel.dispatchEvent(Object.assign(new Event("keydown"), { key: "Tab", shiftKey }));
    panel.ownerDocument.activeElement = target;
    nextFrame?.(16);
    nextFrame = undefined;
  }
  return { panel, footer, field, cancel, tabTo, resize, observe, disconnect, detach, pinned: () => pinned };
}

test("操作栏按窗口与换行后的高度留出滚动位置，窄矮窗口可滚至完整操作栏", (t) => {
  const { panel, footer, resize, observe, disconnect, detach, pinned } = dialogLayout(t);
  assert.deepEqual(
    observe.mock.calls.map((call) => call.arguments[0]),
    [panel, footer],
  );
  resize();
  assert.equal(pinned(), true);
  assert.equal(panel.style.scrollPaddingBottom, "68px");
  panel.clientHeight = 300;
  footer.offsetHeight = 112;
  resize();
  assert.equal(pinned(), false);
  assert.equal(panel.style.scrollPaddingBottom, "");
  panel.clientHeight = 540;
  resize();
  assert.equal(panel.style.scrollPaddingBottom, "120px");
  detach?.();
  assert.equal(disconnect.mock.callCount(), 1);
  assert.equal(panel.style.scrollPaddingBottom, "");
});

test("Tab 到原因框只补滚被吸底栏遮住的部分，底栏按钮和可见字段保持原位置", (t) => {
  const { panel, footer, field, cancel, tabTo, resize, detach } = dialogLayout(t);
  panel.clientHeight = 736;
  footer.offsetHeight = 61;
  resize();
  tabTo(field);
  assert.equal(panel.scrollTop, 32);
  assert.equal(panel.ownerDocument.activeElement, field);
  tabTo(cancel);
  assert.equal(panel.scrollTop, 32);
  tabTo(field, true);
  assert.equal(panel.scrollTop, 32);
  tabTo(cancel);
  footer.offsetHeight = 101;
  resize();
  tabTo(field, true);
  assert.equal(panel.scrollTop, 72);
  assert.equal(footer.getBoundingClientRect().top - field.getBoundingClientRect().bottom, 8);
  detach?.();
});

for (const sample of [
  { label: "培训效果评估", panelTop: 27, start: 135, end: 436, scroll: 433, fieldTop: 387 },
  { label: "报缺安全措施", panelTop: 16, start: 97, end: 447, scroll: 720.5, fieldTop: 408 },
]) {
  test(`Tab 到${sample.label}时只补滚中间表单，反向换焦也保留完整文本框`, (t) => {
    const { panel, footer, field, tabTo, resize, detach } = dialogLayout(t, sample.panelTop);
    panel.clientHeight = 540 - 2 * sample.panelTop;
    panel.scrollHeight = panel.clientHeight;
    footer.offsetHeight = 61;
    resize();
    const form = {
      parentElement: panel,
      overflowY: "auto",
      clientTop: 0,
      clientHeight: sample.end - sample.start,
      scrollTop: sample.scroll,
      scrollHeight: sample.scroll + sample.fieldTop + 80 + 5 - sample.start,
      getBoundingClientRect: () => ({ top: sample.start }),
    };
    function textarea(top: number) {
      return {
        ...field,
        parentElement: form,
        getBoundingClientRect() {
          const y = top + sample.scroll - form.scrollTop;
          return { top: y, bottom: y + 80, height: 80 };
        },
      };
    }
    const last = textarea(sample.fieldTop);
    tabTo(last);
    assert.equal(last.getBoundingClientRect().bottom, sample.end - 4);
    assert.equal(panel.ownerDocument.activeElement, last);
    const previous = textarea(sample.start + 12);
    tabTo(previous, true);
    assert.equal(previous.getBoundingClientRect().top, sample.start + 4);
    assert.equal(panel.scrollTop, 0);
    detach?.();
  });
}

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
