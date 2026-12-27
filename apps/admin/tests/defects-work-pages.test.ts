import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { CategoryList } from "../src/app/dashboard/defects/category-work";
import { StatisticsTables } from "../src/app/dashboard/defects/statistics-work";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构类别按所选设备类型分页，行首可勾选并显示时限和开关", () => {
  const categories = Array.from({ length: 11 }, (_, i) => ({
    id: `demo-${i}`,
    deviceType: "逆变器",
    name: `虚构类别${i}`,
    limitHours: 24,
    enabled: true,
    version: 1,
  }));
  const html = renderToStaticMarkup(
    createElement(CategoryList, {
      deviceType: "逆变器",
      types: ["逆变器", "箱变"],
      categories: [...categories, { ...categories[0], id: "demo-box", deviceType: "箱变", name: "虚构箱变类别" }],
      readOnly: false,
      choose: () => undefined,
      reload: () => undefined,
      select: () => undefined,
    }),
  );
  assert.match(html, /全选本页[\s\S]+类别名称[\s\S]+消缺时限（h）[\s\S]+状态[\s\S]+操作/);
  assert.equal(html.match(/aria-label="选择类别 /g)?.length, 10);
  assert.equal(html.match(/role="switch"/g)?.length, 10);
  assert.match(html, /虚构类别0<\/td><td>24<\/td>/);
  assert.match(html, /第 2 页/);
  assert.doesNotMatch(html, /虚构箱变类别/);
});

test("缺陷统计首屏保留三项页签和站级八列表头", () => {
  const html = renderToStaticMarkup(createElement(StatisticsTables, {}));
  assert.match(html, /缺陷统计[\s\S]+按设备类型[\s\S]+按缺陷类别/);
  assert.deepEqual(
    Array.from(html.matchAll(/<th>([^<]+)<\/th>/g), (match) => match[1]),
    [
      "电站名称",
      "核定容量（MW）",
      "期内新增缺陷",
      "期内逾期完成",
      "期内合格",
      "期内未完成",
      "消缺合格率（%）",
      "消缺完成率（%）",
    ],
  );
  assert.match(html, /暂无数据/);
});

test("虚构电站核定容量与匹配工单数分列，期内指标单独待确认", () => {
  const html = renderToStaticMarkup(
    createElement(StatisticsTables, {
      site: { id: "demo", name: "虚构示范站", capacityMW: 55, approvedMW: 48, owner: "虚构业主" },
      stats: {
        stationId: "demo",
        total: 2,
        open: 1,
        byStatus: { reported: 1, submitted: 0, returned: 0, archived: 1 },
        byDeviceType: { 逆变器: 2 },
        byCategory: { "demo-category": 2 },
      },
    }),
  );
  assert.match(html, /匹配报缺工单 2 条/);
  assert.match(html, /虚构示范站<\/td><td>48<\/td>/);
  assert.equal(html.match(/title="统计口径待确认">—/g)?.length, 6);
});
