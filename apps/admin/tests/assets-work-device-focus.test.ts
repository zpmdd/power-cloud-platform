import { restoreButtonFocus } from "../src/app/dashboard/_components/return-focus";
import { bindingTarget, withBindingTrigger } from "../src/app/dashboard/assets/asset-details";
import { detailTabId, deviceReturnTargets, rememberDeviceTab } from "../src/app/dashboard/assets/device-tabs";
import { focusDevicePicker, focusLocatedDevice } from "../src/app/dashboard/assets/map-device-picker";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备从详情打开分类窗保留原签和回焦入口，清单直开独立查看", () => {
  const device = { kind: "device", id: "虚构设备甲", section: "parameters" } as const;
  const button = { name: "分类绑定与历史" } as HTMLButtonElement;
  const nested = withBindingTrigger(device, button);
  assert.equal(nested.kind, "device");
  assert.equal(detailTabId(nested), detailTabId(device));
  assert.deepEqual(bindingTarget(nested), { id: device.id, trigger: button });
  const returned = withBindingTrigger(nested);
  assert.equal(returned.kind, "device");
  assert.equal(bindingTarget(returned), undefined);
  assert.equal(returned.section, "parameters");
  assert.equal(detailTabId(returned), detailTabId(device));
  assert.deepEqual(bindingTarget({ kind: "binding", id: device.id }), { id: device.id });
});

test("虚构设备详情按各自入口回焦，原行离开清单后回当前视图", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const focused: string[] = [];
  const visible = new Set(["甲设备查看", "设备清单"]);
  function button(label: string) {
    return {
      ownerDocument: doc,
      get isConnected() {
        return visible.has(label);
      },
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        doc.activeElement = { label };
        focused.push(label);
      },
    } as unknown as HTMLButtonElement;
  }

  const view = button("设备清单");
  const first = rememberDeviceTab([], { id: "demo-a", button: button("甲设备查看") });
  visible.add("乙设备名称");
  visible.add("乙设备查看");
  const both = rememberDeviceTab(first, { id: "demo-b", button: button("乙设备名称") });
  const tabs = rememberDeviceTab(both, { id: "demo-b", button: button("乙设备查看") });
  assert.deepEqual(
    tabs.map((tab) => tab.id),
    ["demo-a", "demo-b"],
  );

  function close(id: string) {
    doc.activeElement = body;
    for (const target of deviceReturnTargets(tabs, id, view)) restoreButtonFocus(target);
  }
  close("demo-b");
  close("demo-a");
  visible.delete("甲设备查看");
  close("demo-a");
  assert.deepEqual(focused, ["乙设备查看", "甲设备查看", "设备清单"]);
});

test("虚构设备定位后接回同号选择器，读取中先回页签，保留用户的新焦点", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const visible: string[] = [];
  function button(label: string) {
    return {
      dataset: { devicePicker: label },
      ownerDocument: doc,
      isConnected: true,
      closest: () => null,
      focus(options: FocusOptions) {
        assert.equal(options.preventScroll, true);
        doc.activeElement = this;
      },
      scrollIntoView(options: ScrollIntoViewOptions) {
        assert.deepEqual(options, { block: "nearest", inline: "nearest" });
        visible.push(label);
      },
    } as unknown as HTMLButtonElement;
  }
  const tab = button("位置标注");
  let picker: HTMLButtonElement | null = button("虚构设备乙");
  const panel = { querySelector: () => picker } as unknown as Element;
  focusDevicePicker(panel, "虚构设备乙");
  assert.equal(doc.activeElement, picker);

  doc.activeElement = body;
  picker = null;
  focusDevicePicker(panel, "虚构设备丙", tab);
  assert.equal(doc.activeElement, tab);
  picker = button("虚构设备丙");
  doc.activeElement = button("台账详情");
  focusDevicePicker(panel, "虚构设备丙", tab);
  assert.deepEqual(visible, ["虚构设备乙", "位置标注"]);
});

test("虚构台账详情关窗后按所选页签找到同号设备，地图已有焦点时保持原位", () => {
  const body = {};
  const id = "虚构设备丙";
  const panels = new Map<string, HTMLButtonElement>();
  const doc = {
    body,
    activeElement: body,
    getElementById: (key: string) => ({ querySelector: () => panels.get(key) }),
  };
  function button(panelId?: string) {
    return {
      ownerDocument: doc,
      isConnected: true,
      dataset: { devicePicker: id },
      closest: () => null,
      getAttribute(key: string) {
        if (key === "aria-selected") return "true";
        assert.equal(key, "aria-controls");
        return panelId;
      },
      focus() {
        doc.activeElement = this;
      },
      scrollIntoView() {
        assert.equal(doc.activeElement, this);
      },
    } as unknown as HTMLButtonElement;
  }
  const position = button();
  panels.set("positions", position);
  focusLocatedDevice(button("positions"), id);
  assert.equal(doc.activeElement, position);

  const mapTab = button("map");
  doc.activeElement = body;
  focusLocatedDevice(mapTab, id);
  assert.equal(doc.activeElement, mapTab);
  panels.set("map", button());
  focusLocatedDevice(mapTab, id);
  assert.equal(doc.activeElement, mapTab);
});
