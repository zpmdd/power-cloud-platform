import { cloneElement, createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ComponentRows } from "../src/app/dashboard/assets/component-specs";
import { ModelWorkspace, matchesKeyword } from "../src/app/dashboard/assets/model-workspace";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构型号与厂家按关键字匹配，首屏保留选择、翻页和查看入口", () => {
  const rows = Array.from({ length: 5 }, (_, index) => {
    const code = `DEMO-${index + 1}`;
    const id = `虚构设备${index + 1}`;
    const model = {
      model: code,
      manufacturer: "虚构设备厂家",
      type: "虚构仪表",
      productName: "虚构辐照计",
      modelNote: "虚构型号备注",
      deviceCount: 1,
      deviceIds: [id],
    };
    const device = {
      ...model,
      id,
      name: id,
      stationId: "虚构站",
      status: "normal" as const,
      attachmentId: "",
      areaId: "虚构区",
      areaName: "虚构区",
      areaPath: ["虚构区"],
      componentCount: 0,
      marked: false,
      locked: false,
      version: 1,
      position: null,
      updatedAt: null,
    };
    return { model, members: [device] };
  });
  assert.ok(matchesKeyword(rows[0].model, " demo-1 "));
  assert.ok(matchesKeyword(rows[1].model, "设备厂家"));
  const noop = () => undefined;
  const list = createElement(ModelWorkspace, {
    rows,
    stationId: "虚构站",
    settings: { reload: noop, replace: noop },
    open: noop,
    showDevices: noop,
    reload: noop,
  });
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, list));
  const loading = renderToStaticMarkup(createElement(TooltipProvider, null, cloneElement(list, { rows: undefined })));
  for (const [screen, disabled] of [
    [loading, true],
    [html, false],
  ] as const) {
    const tools = screen.match(/<fieldset\b([^>]*)>([\s\S]*?)<\/fieldset>/);
    assert.ok(tools);
    assert.equal(/\sdisabled(?:=|\s|$)/.test(tools[1]), disabled);
    const filters = tools[2].match(/<form\b([^>]*)>([\s\S]*?)<\/form>/);
    assert.ok(filters);
    assert.doesNotMatch(filters[1], /\shidden(?:=|\s|$)/);
    assert.match(filters[2], /aria-label="设备类型"/);
    assert.match(tools[2], /<button\b(?=[^>]*aria-expanded="true")[^>]*aria-label="收起设备型号筛选"/);
    assert.match(tools[2], /aria-label="刷新设备型号"/);
    assert.match(filters[2], /<input\b[^>]*aria-label="关键字（型号\/目录厂家\/工商全称）"/);
    assert.match(filters[2], /placeholder="型号或厂家"/);
    assert.match(tools[2], /aria-label="型号登记范围"/);
  }
  const status = loading.match(/<div\b[^>]*role="status"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(status);
  assert.equal(status[1].replace(/<[^>]+>/g, "").trim(), "加载中…");
  assert.doesNotMatch(loading, /<table\b/);
  assert.doesNotMatch(html, /加载中…/);
  assert.match(html, /全选当前页型号/);
  assert.equal(html.match(/选择型号 DEMO-/g)?.length, 4);
  const triggers = html.match(/<button\b[^>]*data-slot="tooltip-trigger"[^>]*>/g) ?? [];
  assert.equal(triggers.length, 4);
  for (const [index, trigger] of triggers.entries()) {
    assert.ok(trigger.includes(`aria-label="查看设备型号 DEMO-${index + 1}"`));
    assert.match(trigger, /aria-haspopup="dialog"/);
    assert.doesNotMatch(trigger, /\stitle=/);
  }
  assert.match(html, /查看设备（1）/);
  assert.match(html, /第 2 页/);
  assert.match(html, /虚构型号备注/);
});

test("虚构部件和线路资料共用名称与值列，数量、单位和厂家各自保留", () => {
  const html = renderToStaticMarkup(
    createElement(ComponentRows, {
      parts: [
        {
          id: "虚构部件",
          name: "虚构套管",
          model: "虚构型号",
          deviceId: "虚构设备",
          serialNumber: "虚构序列",
          quantity: 3,
          unit: "支",
          manufacturer: "虚构配件厂",
          properties: [{ name: "生产日期", value: "2025-03", unit: "" }],
        },
      ],
      lines: [{ name: "线路长度（公里）", value: 1.2, unit: "km" }],
    }),
  );
  assert.match(html, /部件型号\/参数值/);
  assert.match(html, /生产日期.*2025-03/);
  assert.match(html, /部件<\/td><td>3<\/td><td>支<\/td><td>虚构配件厂/);
  assert.match(html, /线路长度（公里）.*1\.2.*参数.*km/);
});
