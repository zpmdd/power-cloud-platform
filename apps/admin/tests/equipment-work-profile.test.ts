import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ToolProfile } from "../src/app/dashboard/equipment/record-dialog";
import type { ToolDetail } from "../src/app/dashboard/equipment/records";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构工器具详情按原顺序展示七项资料，校验和领用状态单列一组", () => {
  for (const serialNumber of ["DEMO-SERIAL-A", ""]) {
    const row = {
      project: "虚构项目部",
      name: "虚构验电器",
      code: serialNumber ? "DEMO-A" : "DEMO-B",
      model: `DEMO-${"LONGMODEL".repeat(6)}`,
      cycleMonths: 3,
      serialNumber,
      location: "虚构器具柜",
      status: "stored" as const,
      lastCheckDate: "2026-10-01",
      nextCheckDate: "2027-01-01",
      remarks: "虚构备注",
      version: 1,
    };
    const tool: ToolDetail = {
      ...row,
      id: row.code,
      stationId: "example",
      dueStatus: "soon",
      daysRemaining: 5,
      loan: { state: "ready", asOf: "2026-12-27", reason: "" },
      history: [{ ...row, role: "operator", at: "2026-10-01T10:00:00+08:00" }],
    };
    const html = renderToStaticMarkup(createElement(ToolProfile, { tool }));
    const groups = html.match(/<dl\b[\s\S]*?<\/dl>/g);
    assert.ok(groups && groups.length >= 2, "应分别展示工器具基本信息和台账与校验状态");
    const [basic, status] = groups;
    assert.deepEqual(
      [...basic.matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(([, label, value]) => [label, value]),
      [
        ["项目部", row.project],
        ["名称", row.name],
        ["编号", row.code],
        ["规格型号", row.model],
        ["检验周期（月）", "3"],
        ["出厂编号", serialNumber || "—"],
        ["存放位置", row.location],
      ],
    );
    assert.match(
      status,
      /台账状态.*在库.*最后一次校验日期.*2026-10-01.*下次校验日期.*2027-01-01.*还有 5 天到期.*可领用/,
    );
    assert.match(html, /暂无图片.*备注.*虚构备注.*检验记录.*暂无数据.*校验日期与台账版本/);
  }
});
