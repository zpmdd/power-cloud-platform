import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { DepartmentNotice, isReportAvailable } from "../src/app/dashboard/checklists/department";
import { changeHistoryFilter, ItemResult } from "../src/app/dashboard/checklists/history";
import { ResultPicker, Results } from "../src/app/dashboard/checklists/monthly";
import assert from "node:assert/strict";
import test from "node:test";

test("维护跳转后改选项目只更新当前条件，保留已查询的词和历史月份", () => {
  const filters = {
    month: "2027-02",
    project: "虚构项目部",
    categoryId: "sample",
    itemId: "first",
    status: "submitted",
    reviewStatus: "pending",
    q: "归档",
  };
  const selected = changeHistoryFilter(filters, "itemId", "second");
  assert.deepEqual(selected, { ...filters, itemId: "second" });
  const cleared = changeHistoryFilter(selected, "categoryId", "all");
  assert.deepEqual(cleared, { ...filters, categoryId: undefined, itemId: undefined });
  assert.equal(changeHistoryFilter(cleared, "month", "all").itemId, undefined);
  assert.deepEqual(changeHistoryFilter({}, "status", "draft"), { status: "draft" });
});

test("项目部已占用或尚未核实的空模板不展示本站进度，已有月检照常展示", () => {
  const check = { state: "ready", projectId: "PROJECT-sample", blocked: true } as const;
  const html = renderToStaticMarkup(createElement(DepartmentNotice, { check, refresh: () => undefined }));
  assert.match(html, /本站本月仅显示空模板/);
  assert.match(html, /填报记录与汇总仅含本站数据/);
  assert.ok(!isReportAvailable("pending", check));
  assert.ok(!isReportAvailable("pending", { state: "loading" }));
  assert.ok(!isReportAvailable("pending", { state: "error", message: "虚构错误" }));
  assert.ok(isReportAvailable("pending", { ...check, blocked: false }));
  assert.ok(isReportAvailable("pending", { state: "legacy" }));
  assert.ok(isReportAvailable("draft", { state: "loading" }));
  assert.ok(isReportAvailable("submitted", { state: "loading" }));
});

test("月检选中项保留单选名称和标志，浅深色均覆盖通用选中色", () => {
  for (const result of ["", "ok", "issue"]) {
    const html = renderToStaticMarkup(
      createElement(ResultPicker, {
        item: { category: "虚构资料", name: "交接", result },
        disabled: false,
        onValueChange: assert.fail,
      }),
    );
    assert.match(html, /role="radiogroup".*aria-label="虚构资料 · 交接的检查结果"/);
    const buttons = html.match(/<button .*?<\/button>/g) ?? [];
    assert.equal(buttons.length, 2);
    for (const [index, button] of buttons.entries()) {
      const checked = result === (index ? "issue" : "ok");
      const color = index ? "red" : "teal";
      assert.match(button, /role="radio"/);
      assert.ok(button.includes(`aria-checked="${checked}"`));
      assert.equal(/<svg [^>]*aria-hidden="true"/.test(button), checked);
      assert.ok(button.endsWith(index ? "异常</button>" : "正常</button>"));
      assert.ok(button.includes(`data-[state=on]:bg-${color}-800!`));
      assert.ok(button.includes("data-[state=on]:text-white!"));
      assert.ok(button.includes(`dark:data-[state=on]:bg-${color}-300!`));
      assert.ok(button.includes(`dark:data-[state=on]:text-${color}-950!`));
      assert.ok(button.includes("focus-visible:outline-solid"));
    }
  }
  const issue = renderToStaticMarkup(createElement(ItemResult, { result: "issue" }));
  assert.match(issue, /text-red-800 dark:text-red-200/);
  assert.match(issue, /异常/);
});

test("虚构月检详情按原序区分同名项目，展开后按本行核对类别和项目版本", () => {
  const items = ["a", "b"].map((key, index) => ({
    id: `item-${key}`,
    categoryId: `category-${key}`,
    name: "虚构标牌",
    category: "虚构设施",
    version: index + 2,
    categoryVersion: index + 4,
    result: index ? "issue" : "ok",
    note: index ? "虚构备注" : "",
  }));
  const match = { reportId: "sample", itemId: items[1].id };
  for (const showTrace of [false, true]) {
    const html = renderToStaticMarkup(createElement(Results, { items, detail: { match, showTrace } }));
    const [first, second] = html.split("<tbody>")[1].split("</tr>");
    assert.match(first, /1\. 虚构标牌.*虚构设施.*正常/);
    assert.doesNotMatch(first, /匹配/);
    assert.match(second, /匹配.*2\. 虚构标牌.*虚构设施.*异常.*虚构备注/);
    if (showTrace) {
      const text = (row: string) => row.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      assert.match(text(first), /类别编号 category-a · V4.*项目编号 item-a · V2/);
      assert.match(text(second), /类别编号 category-b · V5.*项目编号 item-b · V3/);
    } else {
      assert.doesNotMatch(html, /编号|category-|item-|V\d/);
    }
  }
});

test("月检核对区把短号和版本分开排版，长号完整保留并可折行", () => {
  const item = {
    category: "虚构设施",
    name: "虚构标牌",
    categoryId: "X1-CKC2",
    id: `X1-${"1234abcd".repeat(6)}`,
    categoryVersion: 4,
    version: 2,
    result: "ok",
    note: "",
  };
  const html = renderToStaticMarkup(createElement(Results, { items: [item], detail: { showTrace: true } }));
  const numbers = Array.from(html.matchAll(/<bdi[^>]*class="([^"]+)"[^>]*>([^<]+)<\/bdi>/g));
  assert.deepEqual(
    numbers.map((entry) => entry[2]),
    [item.categoryId, item.id],
  );
  for (const [, style] of numbers) {
    assert.match(style, /max-w-full/);
    assert.match(style, /wrap-anywhere/);
  }
  assert.match(html, /flex-wrap[^>]*><span[^>]*>类别编号<\/span><bdi[^>]*>X1-CKC2<\/bdi><span[^>]*>· V4<\/span>/);
});
