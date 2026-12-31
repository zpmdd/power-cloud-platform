import { createElement } from "react";

import { parse } from "postcss";
import { renderToStaticMarkup } from "react-dom/server";

import { businessHref } from "../src/app/dashboard/_components/workspace/business";
import { initialWorkspace, visit } from "../src/app/dashboard/_components/workspace/navigation";
import {
  capacityCell,
  defaultFilters,
  matches,
  type SiteProfile,
  selectStations,
} from "../src/app/dashboard/stations/profile";
import { ProfileActions, type ProfileTarget } from "../src/app/dashboard/stations/profile-actions";
import { StationFilters } from "../src/app/dashboard/stations/station-filters";
import { StationNameCell } from "../src/app/dashboard/stations/station-name-cell";
import {
  finishTableRefresh,
  initialTableQuery,
  rememberTableQuery,
  tableSummary,
} from "../src/app/dashboard/stations/station-refresh";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("电站管理在所有容器宽度共用档案布局，主题只调整配色", () => {
  const css = parse(
    readFileSync(new URL("../src/app/dashboard/stations/stations.module.css", import.meta.url), "utf8"),
  );
  css.walkRules((rule) => {
    if (rule.selector.includes("data-theme-preset")) {
      rule.walkDecls(({ prop }) => assert.match(prop, /^(?:color|background-color|border-color)$/));
    }
  });
});

const site = { id: "demo-a", name: "示例甲站（虚构）", capacityMW: 20 };
const profile: SiteProfile = {
  stationId: site.id,
  name: site.name,
  capacityMW: site.capacityMW,
  approvedMW: 21,
  connectedMW: 17,
  deviceCount: 0,
  project: "示例项目（虚构）",
  owner: "示例业主（虚构）",
  ownerAlias: "甲（虚构）",
  description: "演示档案",
  energyType: "光伏",
  dispatchName: "示例甲调（虚构）",
  stationType: "地面光伏",
  serviceMode: "驻站运维",
  serviceStatus: "服务中",
  voltageLevel: "110 kV",
  constructionDate: "未提供",
  gridDate: "未提供",
  operationDate: "未提供",
  status: "inactive",
  version: 1,
  role: "seed",
  at: "2026-01-01T00:00:00+08:00",
};

test("虚构电站卡片和测试站先查看档案，修改入口单独记录模式和回焦按钮", () => {
  for (const manageTrial of [false, true]) {
    const selected: ProfileTarget[] = [];
    const props = { profile, manageTrial, open: (target: ProfileTarget) => selected.push(target) };
    const actions = ProfileActions({ ...props, editable: true });
    const html = renderToStaticMarkup(actions);
    assert.equal(html.replace(/<[^>]*>/g, ""), manageTrial ? "查看档案修改与启停" : "档案详情修改");
    assert.equal(html.match(/aria-haspopup="dialog"/g)?.length, 2);
    const [view, edit] = actions.props.children;
    const viewButton = { name: "查看档案" };
    const editButton = { name: "修改档案" };
    view.props.onClick({ currentTarget: viewButton });
    edit.props.onClick({ currentTarget: editButton });
    assert.deepEqual(selected, [
      { id: profile.stationId, readOnly: true, trigger: viewButton },
      { id: profile.stationId, readOnly: false, trigger: editButton },
    ]);
    const read = renderToStaticMarkup(ProfileActions({ ...props, editable: false }));
    assert.equal(read.replace(/<[^>]*>/g, ""), manageTrial ? "查看档案" : "档案详情");
  }
});

test("虚构站按业主、电站、调度名称和四项分类联查，服务状态独立于档案启停", () => {
  const filters = {
    ...defaultFilters,
    stationId: site.id,
    owner: profile.owner,
    keyword: "甲调",
    stationType: "地面光伏",
    serviceMode: "驻站运维",
    serviceStatus: "服务中",
    voltageLevel: "110 kV",
  };
  assert.ok(matches(site, profile, filters, "table"));
});

test("虚构电站列表重读后仅用本次筛选匹配新档案", () => {
  const { recent } = visit(initialWorkspace, businessHref("stations"));
  const scope = { role: "operator", stationId: site.id } as const;
  const filters = { ...defaultFilters, owner: profile.owner, stationId: site.id, serviceStatus: "服务中" };
  const query = { filters, open: false, more: true };
  rememberTableQuery(recent, scope, query);
  const restoredQuery = initialTableQuery(recent, scope);
  assert.deepEqual(restoredQuery, query);
  const restored = restoredQuery.filters;
  finishTableRefresh(recent);
  assert.deepEqual(restored, filters);
  const other = { ...site, id: "demo-b", name: "示例乙站（虚构）" };
  const records = [
    { site: other, profile: { ...profile, stationId: other.id, name: other.name } },
    { site: { ...site }, profile: { ...profile, version: 2, dispatchName: "虚构甲调新名" } },
  ];
  const rows = records.filter((row) => matches(row.site, row.profile, restored, "table"));
  assert.deepEqual(
    rows.map((row) => row.profile.dispatchName),
    ["虚构甲调新名"],
  );
  assert.deepEqual(initialTableQuery(recent, scope), { filters: defaultFilters, open: true, more: false });
});

test("虚构电站档案读回期间已选下拉显示加载提示，读完沿用服务方式和关键字", () => {
  const filters = {
    ...defaultFilters,
    stationId: site.id,
    owner: profile.owner,
    keyword: "（虚构）",
    stationType: "地面光伏",
    serviceMode: "驻站运维",
    serviceStatus: "服务中",
    voltageLevel: "110 kV",
  };
  function render(loading: boolean, more = false) {
    return renderToStaticMarkup(
      createElement(StationFilters, {
        table: true,
        more,
        loading,
        filters,
        stations: loading ? [] : [site],
        profiles: loading ? [] : [profile],
        change: () => undefined,
      }),
    );
  }
  const waiting = render(true);
  assert.equal(waiting.match(/选项加载中…/g)?.length, 6);
  assert.match(waiting, /aria-label="筛选服务方式"[^>]*aria-busy="true"/);
  assert.doesNotMatch(waiting, /驻站运维|示例甲站|示例业主/);
  const ready = render(false);
  assert.match(ready, /data-fields="extra"[^>]*hidden/);
  assert.match(ready, /更多条件<span>\(4\)<\/span>/);
  const expanded = render(false, true);
  assert.doesNotMatch(expanded, /data-fields="extra"[^>]*hidden/);
  assert.match(expanded, /收起更多<span>\(4\)<\/span>/);
  assert.equal(expanded.match(/data-filter-grid=/g)?.length, 1);
  assert.equal(expanded.match(/data-field=/g)?.length, 7);
  assert.equal(expanded.match(/data-actions=/g)?.length, 1);
  assert.ok(expanded.indexOf("data-actions=") > expanded.lastIndexOf("data-field="));
  for (const html of [ready, expanded]) {
    const extraId = html.match(/data-fields="extra" id="([^"]+)"/)?.[1];
    assert.ok(extraId && html.includes(`aria-controls="${extraId}"`));
  }
  const fields = [...expanded.matchAll(/<label for="([^"]+)">([^<]+)<\/label>/g)];
  assert.deepEqual(
    fields.map(([, , label]) => label),
    ["业主", "电站名称", "关键字", "电站类型", "服务方式", "电站状态", "电压等级"],
  );
  for (const [, id] of fields) assert.ok(expanded.includes(`id="${id}"`));
  assert.equal(ready.match(/aria-busy="false"/g)?.length, 6);
  assert.doesNotMatch(ready, /选项加载中…|data-placeholder=/);
  for (const html of [waiting, ready]) {
    assert.match(html, /value="（虚构）"/);
    assert.doesNotMatch(html, /需重选|aria-invalid="true"/);
  }
  assert.ok(matches(site, profile, filters, "table"));
});

test("核定和实际容量分别按三位小数展示，实际缺项保留空值", () => {
  assert.equal(capacityCell(profile.approvedMW), "21.000");
  assert.equal(capacityCell(profile.actualMW), "—");
  const measured = { ...profile, actualMW: 18.5 };
  assert.equal(capacityCell(measured.actualMW), "18.500");
  assert.ok(matches(site, measured, { ...defaultFilters, keyword: "18.500" }, "table"));
});

test("本页全选和取消只改变本页的虚构电站", () => {
  const page = ["demo-b", "demo-c"];
  const selected = selectStations([site.id, "demo-b"], page, true);
  assert.deepEqual(selected, [site.id, ...page]);
  assert.deepEqual(selectStations(selected, page, false), [site.id]);
});

test("更多条件与整组筛选分别收起时，摘要保留同次读取的授权条件", () => {
  const filters = { ...defaultFilters, serviceStatus: "服务中" };
  const query = { filters, open: true, more: false };
  assert.equal(tableSummary(query, [profile], false), "已筛选 1 项 · 服务中");
  const collapsed = {
    filters: { ...filters, owner: profile.owner, stationId: site.id, keyword: " 110 " },
    open: false,
    more: true,
  };
  assert.equal(tableSummary(collapsed, [], true), "已筛选 4 项");
  assert.equal(
    tableSummary(collapsed, [profile], false),
    `已筛选 4 项 · ${profile.owner} / ${site.name} · ${site.id} / 110 / 服务中`,
  );
  assert.equal(tableSummary({ ...collapsed, filters: defaultFilters }, [profile], false), "");
});

test("卡片沿用独立关键词、档案状态和装机区间，并共用筛选网格", () => {
  const filters = { ...defaultFilters, keyword: profile.ownerAlias, min: "10", max: "25", status: "inactive" };
  const html = renderToStaticMarkup(
    createElement(StationFilters, {
      filters,
      stations: [site],
      profiles: [profile],
      change: () => undefined,
    }),
  );
  assert.equal(html.match(/data-filter-grid=/g)?.length, 1);
  assert.equal(html.match(/data-field=/g)?.length, 7);
  assert.match(html, /筛选档案状态/);
  assert.match(html, /装机容量下限 \(MW\)[^>]*value="10"/);
  assert.match(html, /装机容量上限 \(MW\)[^>]*value="25"/);
  assert.ok(matches(site, profile, filters));
});

test("电站和调度名称保留完整虚构尾注与可访问名", () => {
  for (const value of [site.name, "示例甲调（虚构）", "示例甲方（虚构）"]) {
    const cell = renderToStaticMarkup(createElement(StationNameCell, { value }));
    assert.ok(cell.includes(`aria-label="${value}"`));
    assert.match(cell, /<span data-fiction="">（虚构）<\/span>/);
    assert.equal(cell.replace(/<[^>]*>/g, ""), value);
  }
  assert.equal(renderToStaticMarkup(createElement(StationNameCell, { value: "未提供" })), "<td>未提供</td>");
});
