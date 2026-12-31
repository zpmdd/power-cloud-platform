import { focusDirectoryStep } from "../src/app/dashboard/organization/directory-actions";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构目录表单先聚焦核对标题，返回后聚焦名称输入框", () => {
  const focused: string[] = [];
  const panel = {
    scrollTop: 80,
    closest: () => null,
    querySelector(selector: string) {
      assert.equal(selector, "[data-edit-start]:enabled");
      return { focus: () => focused.push("名称") };
    },
  };
  const heading = {
    closest: () => panel,
    focus: () => focused.push("核对"),
  } as unknown as HTMLHeadingElement;

  focusDirectoryStep(heading, true);
  assert.equal(panel.scrollTop, 0);
  focusDirectoryStep(heading, false);
  assert.deepEqual(focused, ["核对", "名称"]);
});
