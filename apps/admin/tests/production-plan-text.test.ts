import { validatePlanText } from "../src/app/dashboard/production/plan-text";
import assert from "node:assert/strict";
import test from "node:test";

const sample = { name: "虚构方案", title: "虚构任务", category: "演示", cycle: "逐月" };

test("方案名称、任务类别和执行周期去首尾空白后最多 224 个码点，超限按字段提示且保留原文", () => {
  for (const [key, label] of [
    ["name", "方案名称"],
    ["category", "任务类别"],
    ["cycle", "执行周期"],
  ] as const) {
    for (const char of ["甲", "𠀀"]) {
      const value = char.repeat(224);
      const exact = { ...sample, [key]: `\u0085　${value} \u001f` };
      assert.deepEqual(validatePlanText(exact), { cleaned: { ...sample, [key]: value }, errors: {} });
      const long = { ...sample, [key]: ` ${value}${char} ` };
      const { cleaned, errors } = validatePlanText(long);
      assert.deepEqual(Object.keys(errors), [key]);
      assert.match(errors[key] ?? "", new RegExp(`${label}.*224`));
      assert.equal(cleaned[key], value + char);
      assert.equal(long[key], ` ${value}${char} `);
    }
  }
});

test("短值与内部空白保留，纯空白清空，原文总长仍限 1000 个码点", () => {
  assert.deepEqual(validatePlanText(sample), { cleaned: sample, errors: {} });
  assert.equal(validatePlanText({ ...sample, category: " 甲 乙 " }).cleaned.category, "甲 乙");
  assert.equal(validatePlanText({ ...sample, cycle: "　\u0085 " }).cleaned.cycle, "");
  const value = " ".repeat(776) + "𠀀".repeat(224);
  for (const key of ["name", "category", "cycle"] as const) {
    assert.deepEqual(validatePlanText({ ...sample, [key]: value }).errors, {});
    assert.match(validatePlanText({ ...sample, [key]: `${value} ` }).errors[key] ?? "", /1000/);
  }
});

test("任务内容保留 1000 个码点上限，不能按名称上限或 UTF-16 长度截断", () => {
  for (const char of ["甲", "𠀀"]) {
    const title = char.repeat(1000);
    assert.deepEqual(validatePlanText({ ...sample, title }), { cleaned: { ...sample, title }, errors: {} });
    assert.match(validatePlanText({ ...sample, title: title + char }).errors.title ?? "", /任务内容.*1000/);
    assert.match(validatePlanText({ ...sample, title: ` ${title}` }).errors.title ?? "", /任务内容.*1000/);
  }
});
