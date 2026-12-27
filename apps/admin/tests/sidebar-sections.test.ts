import { sidebarRows, sidebarSections } from "../src/app/dashboard/_components/sidebar/sidebar-sections";
import { type BusinessView, businessHref, findBusiness } from "../src/app/dashboard/_components/workspace/business";
import { type PageGroup, pages } from "../src/app/dashboard/_components/workspace/navigation";
import assert from "node:assert/strict";
import test from "node:test";

// 模拟虚构站点已开放的一组工作台入口。
function group(id: string, label: string, ...keys: BusinessView[]): PageGroup {
  const items = keys.map((key) => {
    const entry = findBusiness(key);
    assert.ok(entry);
    return { ...pages[0], id: key, title: entry.title, url: businessHref(key), group: label };
  });
  return { id, label, items };
}

const home = group("work-home", "首页", "home");
const system = group("work-system", "系统管理", "users", "roles");
const direct = group("work-operations", "生产管理", "operations", "knowledge");
const model = group("work-production-models", "电站模型管理", "models", "devices");
const power = group("work-production-power", "电量管理", "daily");
const extra = { id: "power", label: "电量管理", items: [pages[0]] };
const groups = [home, system, direct, model, power, extra];

test("首页默认展示系统目录，浏览生产管理时保留直接入口和目录顺序", () => {
  const start = sidebarSections(groups, home.items[0]);
  assert.deepEqual(start.labels, ["系统功能管理", "生产管理", "扩展功能"]);
  assert.deepEqual(start.groups, [system]);
  const preview = sidebarSections(groups, home.items[0], "生产管理");
  assert.deepEqual(preview.groups, [direct, model, power]);
  const rows = sidebarRows(preview.groups, home.items[0], [], []);
  assert.deepEqual(
    rows.map(({ direct, open }) => [direct, open]),
    [
      [true, true],
      [false, false],
      [false, false],
    ],
  );
  assert.deepEqual(
    preview.groups[0].items.map((item) => item.title),
    ["设备运维中心", "缺陷知识中心"],
  );
});

test("工作台按当前入口跟随分区，区分同名的电量管理目录", () => {
  assert.equal(sidebarSections(groups, direct.items[0]).selected, "生产管理");
  const production = sidebarSections(groups, power.items[0]);
  assert.equal(production.selected, "生产管理");
  const rows = sidebarRows(production.groups, power.items[0], [], [model.id]);
  assert.deepEqual(
    rows.filter((row) => row.open).map((row) => row.id),
    [direct.id, model.id, power.id],
  );
  assert.equal(sidebarSections(groups, extra.items[0]).selected, "扩展功能");
  assert.equal(sidebarSections(groups, system.items[1]).selected, "系统功能管理");
});

test("原分组及含固定首页的定制菜单沿用已应用的目录", () => {
  const custom = { ...extra, id: "custom", label: "虚构示例目录" };
  assert.deepEqual(sidebarSections([extra]).groups, [extra]);
  const applied = sidebarSections([home, custom], home.items[0]);
  assert.deepEqual(applied.labels, []);
  assert.deepEqual(applied.groups, [custom]);
});

test("运维中心打开设备详情时选中台账，回到列表恢复运维中心", () => {
  const source = direct.items[0];
  const target = model.items[1];
  const detail = sidebarSections(groups, source, undefined, target.url);
  assert.equal(detail.current, target);
  assert.equal(detail.selected, "生产管理");
  assert.ok(sidebarRows(detail.groups, detail.current, [], []).find((row) => row.id === model.id)?.open);
  assert.equal(sidebarSections(groups, source).current, source);
});
