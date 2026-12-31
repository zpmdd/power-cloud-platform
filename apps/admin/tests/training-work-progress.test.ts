import { sidebarSections } from "../src/app/dashboard/_components/sidebar/sidebar-sections";
import { type BusinessView, businessHref } from "../src/app/dashboard/_components/workspace/business";
import { pageFor, workspaceDefaults } from "../src/app/dashboard/_components/workspace/navigation";
import { completedOriginalsHint } from "../src/app/dashboard/training/photo-upload";
import { canMaintainLesson } from "../src/app/dashboard/training/training-photo";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构培训的工作台按登记进度展示操作，独立页可维护已完成记录", () => {
  assert.equal(canMaintainLesson("operator", true, null), true);
  assert.equal(canMaintainLesson("operator", true, "processing"), true);
  assert.equal(canMaintainLesson("operator", true, "completed"), false);
  assert.equal(canMaintainLesson("operator", false, "completed"), true);
});

test("虚构已完成培训的原件提示只引用当前页可见的关联模块", () => {
  function hintFor(view: BusinessView) {
    const { related } = sidebarSections(workspaceDefaults, pageFor(businessHref(view)));
    return completedOriginalsHint(related?.target);
  }
  assert.equal(hintFor("training"), "已完成的培训在工作台只读。可在“培训与持证”追加原件。");
  assert.equal(hintFor("certificates"), "已完成的培训在工作台只读。");
  assert.equal(hintFor("certificate-statistics"), "已完成的培训在工作台只读。");
});
