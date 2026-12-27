import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import {
  type ModelSetting,
  registeredNameText,
  settingChange,
  validSettingHistory,
  verifiedSetting,
} from "../src/app/dashboard/assets/model-registration";
import { ModelWorkspace, matchesKeyword } from "../src/app/dashboard/assets/model-workspace";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

const old: ModelSetting = {
  stationId: "虚构站",
  model: "虚构型号",
  type: "虚构仪表",
  manufacturer: "虚构目录厂家",
  deviceIds: ["虚构设备"],
  version: 1,
  role: "operator",
  status: "enabled",
  at: "2026-01-01T12:00:00+08:00",
  note: "虚构备注",
  reason: "首次设置",
};
const name = "虚构仪表制造有限公司";
const current = { ...old, registeredManufacturerName: name, reason: "补充虚构全称", version: 2 };

test("虚构型号单独补充工商全称，回执与历史保持不同版本的登记内容", () => {
  const change = settingChange(old, "enabled", old.note, current.reason, ` ${name} `);
  assert.ok(change);
  assert.equal(change.registeredManufacturerName, name);
  assert.equal(change.manufacturer, old.manufacturer);
  assert.equal(verifiedSetting(old, change, current), current);
  assert.ok(validSettingHistory([current, old], old.stationId, old.model));
  assert.deepEqual(
    [current, old].map((row) => registeredNameText(row)),
    [name, "未登记"],
  );
});

test("虚构型号列表同时显示工商全称和目录厂家，两者均可按关键字查询", () => {
  const model = { ...old, deviceCount: 1 };
  assert.ok(matchesKeyword(model, "仪表制造", false, name));
  assert.ok(matchesKeyword(model, "目录厂家", false, name));
  const device = {
    ...model,
    id: old.deviceIds[0],
    name: "虚构设备",
    status: "normal" as const,
    attachmentId: "",
    areaId: "虚构区",
    areaName: "虚构区",
    areaPath: ["虚构区"],
    componentCount: 0,
    marked: false,
    locked: false,
    position: null,
    updatedAt: null,
  };
  const noop = () => undefined;
  const list = createElement(ModelWorkspace, {
    stationId: old.stationId,
    rows: [{ model, members: [device] }],
    settings: { data: [current], reload: noop, replace: noop },
    open: noop,
    showDevices: noop,
    reload: noop,
  });
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, list));
  assert.match(html, /型号厂家（工商）.*型号名称/);
  assert.match(html, /虚构仪表制造有限公司.*目录厂家　虚构目录厂家/);
});
