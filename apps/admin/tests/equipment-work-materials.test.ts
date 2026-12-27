import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ToolMaterials } from "../src/app/dashboard/equipment/tool-materials";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构器具仅登记台账校验日期时，详情保留备注和检验记录空表", () => {
  const tool = {
    code: "DEMO-A",
    remarks: "",
    history: [
      {
        code: "DEMO-A",
        remarks: "",
        project: "虚构项目",
        name: "虚构器具",
        model: "",
        location: "",
        serialNumber: "",
        version: 1,
        role: "operator" as const,
        at: "2026-11-15T10:00:00+08:00",
        status: "stored" as const,
        cycleMonths: 3,
        lastCheckDate: "2026-10-15",
        nextCheckDate: "2027-01-15",
      },
    ],
  };
  const html = renderToStaticMarkup(createElement(ToolMaterials, { tool }));
  assert.match(html, /暂无图片.*备注.*检验记录.*序号.*校验日期.*下次校验日期.*校验报告.*合格证.*暂无数据/);
  assert.doesNotMatch(html, /2026-10-15|2027-01-15/);
});
