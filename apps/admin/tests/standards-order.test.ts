import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { adjacentOrderButton, followOrderButton, OrderButtons } from "../src/app/dashboard/standards/shared";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构巡视项目按行定位，上下移动保留首尾限制，移除经更多进入", () => {
  const rows = ["虚构色块甲", "虚构色块乙", "虚构色块丙"];
  rows.forEach((_, index) => {
    const label = `第 ${index + 1} 项`;
    const removeId = `inspection-${index}-remove`;
    const html = renderToStaticMarkup(
      createElement(OrderButtons, { rows, index, label, removeId, update: () => undefined }),
    );
    assert.ok(html.includes(`id="${removeId}"`));
    const buttons = [...html.matchAll(/<button\b([^>]*)>([^<]+)<\/button>/g)];
    assert.deepEqual(
      buttons.map((match) => match[2]),
      ["上移", "下移", "更多"],
    );
    assert.equal(buttons[0][1].includes("disabled="), index === 0);
    assert.equal(buttons[1][1].includes("disabled="), index === rows.length - 1);
    assert.ok(buttons[2][1].includes(`aria-label="更多操作 · ${label}"`));
    assert.match(buttons[2][1], /aria-description="移除"/);
    assert.match(buttons[2][1], /aria-haspopup="menu"/);
  });
});

test("虚构项目移到首尾时接续同项反向按钮，中间行和用户另选的焦点保留", () => {
  const body = {};
  const doc = { body, activeElement: body };
  const scrolled: string[] = [];
  const row: HTMLButtonElement[] = ["上移", "下移", "更多"].map(
    (label) =>
      ({
        ownerDocument: doc,
        isConnected: true,
        disabled: false,
        parentElement: { querySelector: () => row.find((button) => !button.disabled) },
        closest: () => null,
        focus() {
          doc.activeElement = this;
        },
        scrollIntoView() {
          scrolled.push(label);
        },
      }) as unknown as HTMLButtonElement,
  );
  const [up, down, more] = row;
  up.focus();
  up.disabled = true;
  followOrderButton(up);
  assert.equal(doc.activeElement, down);

  up.disabled = false;
  followOrderButton(down);
  assert.equal(doc.activeElement, down);
  down.disabled = true;
  doc.activeElement = body;
  followOrderButton(down);
  assert.equal(doc.activeElement, up);

  more.focus();
  followOrderButton(down);
  assert.equal(doc.activeElement, more);
  assert.deepEqual(scrolled, ["下移", "下移", "上移"]);
});

test("移除虚构项优先接续下一行，末行回上一行，清空时区分新增项目与引用控件", () => {
  const [first, second, third, add] = ["甲", "乙", "丙", "新增项目"].map((name) => ({ name }));
  function form(rows: (typeof first)[], project = false) {
    return {
      querySelectorAll: () => rows,
      querySelector: () => (project ? add : null),
    } as unknown as HTMLFormElement;
  }
  const group = form([first, second, third]);
  assert.equal(adjacentOrderButton(group, 1), third);
  assert.equal(adjacentOrderButton(group, 2), second);
  assert.equal(adjacentOrderButton(form([first], true), 0), add);
  assert.equal(adjacentOrderButton(form([first]), 0), null);
});
