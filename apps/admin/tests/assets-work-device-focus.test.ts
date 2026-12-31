import { restoreButtonFocus } from "../src/app/dashboard/_components/return-focus";
import { bindingTarget, withBindingTrigger } from "../src/app/dashboard/assets/asset-details";
import { detailTabId, deviceReturnTargets, rememberDeviceTab } from "../src/app/dashboard/assets/device-tabs";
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
