import {
  businessEntries,
  businessHref,
  findBusiness,
  homeHref,
  productionTab,
} from "../src/app/dashboard/_components/workspace/business";
import assert from "node:assert/strict";
import test from "node:test";

test("首页、系统与生产管理按业务分开定位，两个共用模块的统计页可分别访问", () => {
  assert.equal(businessEntries.length, 54);
  assert.equal(businessHref(businessEntries[0].key), homeHref);
  assert.deepEqual(
    businessEntries.slice(1, 5).map((entry) => entry.title),
    ["用户管理", "角色管理", "菜单管理", "部门管理"],
  );
  assert.equal(new Set(businessEntries.map(({ key }) => businessHref(key))).size, 54);
  assert.deepEqual(
    businessEntries.slice(5, 7).map((entry) => entry.title),
    ["设备运维中心", "缺陷知识中心"],
  );
  assert.equal(findBusiness("generation-month")?.title, "生产电量月度统计");
  assert.equal(findBusiness("generation-year")?.title, "生产电量年度统计");
  assert.equal(businessEntries.at(-1)?.title, "安全持证管理");
  assert.equal(findBusiness("exchange")?.section, "records");
  assert.equal(findBusiness("grid-statistics")?.section, "reports");
  assert.equal(findBusiness("owner-comparison")?.section, "reports");
});

test("生产方案、下达、审核、执行和维护按各自入口定位", () => {
  assert.deepEqual(
    businessEntries.filter((item) => item.section === "production").map(({ key }) => productionTab(key)),
    ["plans", "plans", "plans", "plans", "review", "execute", "history"],
  );
  assert.equal(productionTab(), "");
});
