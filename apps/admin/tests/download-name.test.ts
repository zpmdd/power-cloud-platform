import { downloadName } from "../src/lib/download-name";
import assert from "node:assert/strict";
import test from "node:test";

test("报表与样表只加一次平台名称，保留筛选条件与虚构标记", () => {
  for (const name of ["S1-任务执行统计-2026年1至12月-全部任务.csv", "巡检派单-S1（虚构样表）.CSV", "航巡报告-S1.zip"]) {
    assert.equal(downloadName(name), `电力云平台-${name}`);
    assert.equal(downloadName(downloadName(name)), `电力云平台-${name}`);
  }
});

test("归档附件不随报表改名", () => {
  assert.equal(downloadName("示例.pdf"), "示例.pdf");
  assert.equal(downloadName("示例.zip", true), "示例.zip");
  assert.equal(downloadName("示例.csv", true), "示例.csv");
});
