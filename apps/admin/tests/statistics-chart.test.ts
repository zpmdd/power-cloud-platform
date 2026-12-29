import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { revealReading, StatisticsChart } from "../src/app/dashboard/_components/statistics-chart";
import { categoryAxis, chartModel, linePaths } from "../src/app/dashboard/_components/statistics-chart-model";
import assert from "node:assert/strict";
import test from "node:test";

const example = {
  title: "虚构月度电量",
  unit: "万千瓦时",
  series: ["计划", "实绩"],
  decimals: 2,
  data: [
    { label: "一月", values: [2, 0] },
    { label: "二月", values: [3, null] },
    { label: "三月", values: [1, -0.5] },
  ],
} as const;

test("虚构月报共用零线，折线和面积在缺报月份断开", () => {
  const model = chartModel(example.data, example.series);
  assert.ok(model);
  assert.ok(model.percent(-0.5) < model.percent(0) && model.percent(0) < model.percent(3));
  assert.ok(model.ticks.includes(0));
  const { line, area } = linePaths(model.rows, 1, model.percent);
  assert.equal(line.match(/M/g)?.length, 2);
  assert.equal(area.match(/Z/g)?.length, 2);
  assert.ok(!line.includes("L"));
});

test("虚构同月日统计只在横轴简写，读数保留完整日期和微小非零值", () => {
  const data = [
    { label: "2026-03-01", values: [0.001] },
    { label: "2026-03-02", values: [1.1] },
  ] as const;
  assert.deepEqual(categoryAxis(data, 1).labels, ["01", "02"]);
  const html = renderToStaticMarkup(
    createElement(StatisticsChart, { ...example, data, series: ["实绩"], kind: "line" }),
  );
  assert.match(html, /2026-03-01，实绩 0.001 万千瓦时/);
  assert.match(html, /<linearGradient/);
});

test("三种虚构统计图均提供带单位的逐项读数和一个键盘入口", () => {
  for (const kind of ["bar", "line", "horizontal"] as const) {
    const html = renderToStaticMarkup(createElement(StatisticsChart, { ...example, kind }));
    assert.match(html, /一月，计划 2.00 万千瓦时，实绩 0.00 万千瓦时/);
    assert.match(html, /二月，计划 3.00 万千瓦时，实绩 无数据/);
    assert.match(html, /三月，计划 1.00 万千瓦时，实绩 -0.50 万千瓦时/);
    assert.equal(html.match(/tabindex="0"/gi)?.length, 1);
    assert.equal(html.split(">一月<").length - 1, kind === "horizontal" ? 1 : 2);
    assert.doesNotMatch(html, /NaN|Infinity/);
  }
});

test("虚构单项零值可以读数，全部未报时不绘制", () => {
  const draw = (value: number | null) =>
    renderToStaticMarkup(
      createElement(StatisticsChart, {
        ...example,
        kind: "line",
        data: [{ label: "虚构甲类", values: [value, null] }],
      }),
    );
  assert.match(draw(0), /虚构甲类，计划 0.00 万千瓦时/);
  const empty = draw(null);
  assert.match(empty, /暂无统计数据/);
  assert.doesNotMatch(empty, /<svg|<button/);
});

test("虚构年报首个有效月可为零，空月仍可选，细小非零数保留原精度", () => {
  const data = [
    ...Array.from({ length: 9 }, (_, index) => ({ label: `${index + 1} 月`, values: [null, null] })),
    { label: "10 月", values: [null, 0] },
    { label: "11 月", values: [525, 1.4536] },
    { label: "12 月", values: [410, 0] },
  ];
  const html = renderToStaticMarkup(createElement(StatisticsChart, { ...example, kind: "bar", decimals: 4, data }));
  const buttons = html.match(/<button[^>]*>/g) ?? [];
  assert.equal(buttons.length, 12);
  assert.match(buttons[0], /1 月，计划 无数据，实绩 无数据/);
  assert.match(buttons[9], /10 月，计划 无数据，实绩 0.0000 万千瓦时/);
  assert.match(buttons[9], /aria-pressed="true"/);
  assert.match(buttons[9], /tabindex="0"/i);
  assert.match(buttons[10], /11 月，计划 525.0000 万千瓦时，实绩 1.4536 万千瓦时/);
});

test("虚构年报缩窄后仅定位离开视区的选中月，等宽通知保留手动横滚", (t) => {
  let resize: () => void = () => assert.fail("图表未开始监听尺寸变化");
  const disconnect = t.mock.fn();
  const original = globalThis.ResizeObserver;
  t.after(() => {
    if (original) globalThis.ResizeObserver = original;
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  });
  globalThis.ResizeObserver = class {
    constructor(private readonly notify: ResizeObserverCallback) {}
    observe(target: Element) {
      assert.equal(target, plot);
      resize = () => this.notify([], this);
    }
    disconnect = disconnect;
    unobserve = disconnect;
  };

  const bounds = (left: number, width: number) => ({ left, width, right: left + width });
  let month = 10;
  const plot = {
    clientWidth: 600,
    scrollWidth: 600,
    scrollLeft: 0,
    getBoundingClientRect: () => bounds(80, plot.clientWidth),
    querySelector: (selector: string) => {
      assert.equal(selector, 'button[aria-pressed="true"]');
      return { getBoundingClientRect: () => bounds(80 + (month - 1) * 50 - plot.scrollLeft, 50) };
    },
  };
  const detach = revealReading(plot as unknown as HTMLDivElement);
  assert.equal(plot.scrollLeft, 0);
  plot.clientWidth = 200;
  resize();
  assert.equal(plot.scrollLeft, 375);
  plot.clientWidth = 180;
  resize();
  assert.equal(plot.scrollLeft, 375);
  plot.scrollLeft = 80;
  resize();
  assert.equal(plot.scrollLeft, 80);
  month = 4;
  plot.scrollLeft = 300;
  plot.clientWidth = 210;
  resize();
  assert.equal(plot.scrollLeft, 70);
  detach?.();
  assert.equal(disconnect.mock.callCount(), 1);
});
