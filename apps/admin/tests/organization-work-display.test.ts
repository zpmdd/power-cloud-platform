import { localDirectoryCsv, registrationTime } from "../src/app/dashboard/organization/directory-display";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构目录的首次登记时间按东八区显示到秒", () => {
  assert.equal(registrationTime("2026-01-08T10:23:45+08:00"), "2026-01-08 10:23:45");
});

test("本地虚构清单按页面顺序保留内置称呼和分配状态", () => {
  const result = localDirectoryCsv(
    [
      { name: "原值守岗", assignable: false },
      { name: "虚构自填称呼", assignable: true },
      { name: "巡检主管", assignable: true },
    ],
    true,
  );
  assert.equal(result.count, 2);
  assert.equal(result.csv, "\uFEFF角色名称（本地虚构）,分配状态\r\n原值守岗,停用\r\n巡检主管,启用\r\n");
});

test("收起状态列时本地虚构清单只含显示名称", () => {
  const result = localDirectoryCsv([{ name: "日报填报员", assignable: true }], false);
  assert.equal(result.csv, "\uFEFF角色名称（本地虚构）\r\n日报填报员\r\n");
});
