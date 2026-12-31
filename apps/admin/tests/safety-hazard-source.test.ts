import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { AssignmentFields, PlanFields } from "../src/app/dashboard/safety/_components/record-fields";
import { HazardSource, HazardSourceButton } from "../src/app/dashboard/safety/_components/records";
import type { Hazard } from "../src/app/dashboard/safety/_components/safety";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构检查计划和隐患初填保留必填项与日期下限，空白时不预报输入错误", () => {
  const plan = renderToStaticMarkup(createElement(PlanFields, { project: "虚构项目" }));
  const assignment = renderToStaticMarkup(
    createElement(AssignmentFields, { foundDate: "2032-04-02", due: "", changeDue: () => undefined }),
  );
  assert.match(plan, /检查单位.*<input(?=[^>]*name="unit")[^>]*required="".*计划检查日期.*检查内容/);
  assert.match(assignment, /整改期限.*<input(?=[^>]*name="dueDate")(?=[^>]*min="2032-04-02")[^>]*required=""/);
  assert.doesNotMatch(plan + assignment, /role="alert"|aria-invalid="true"|aria-describedby="safety-due-error"/);
});

test("本页勾选一条虚构隐患，入口标明原号，来源保留完整检查编号", () => {
  const row: Hazard = {
    id: "fictional-hazard-01",
    stationId: "fictional-station",
    project: "虚构项目",
    version: 1,
    archivedAt: null,
    history: [],
    status: "registered",
    inspectionId: "fictional-inspection-27",
    location: "虚构位置",
    description: "虚构隐患",
    owner: "虚构责任人",
    foundDate: "2032-04-01",
    dueDate: "2032-04-05",
    rectification: "",
  };
  const button = renderToStaticMarkup(createElement(HazardSourceButton, { selected: [row], open: () => undefined }));
  assert.ok(button.includes(`查看隐患 #${row.id} 的来源与留存`));
  assert.match(button, /查看来源与留存/);
  const source = renderToStaticMarkup(createElement(HazardSource, { inspectionId: row.inspectionId }));
  assert.ok(source.includes(`关联检查 #${row.inspectionId}`));
  assert.match(source, /保留原号、发现日期和检查关联/);
});

test("虚构独立登记隐患说明来源和处理记录去向", () => {
  const source = renderToStaticMarkup(createElement(HazardSource, { inspectionId: null }));
  assert.match(source, /独立登记，未关联检查/);
  assert.match(source, /历次调整、整改、退回与复查销号可在处理记录中查看/);
});
