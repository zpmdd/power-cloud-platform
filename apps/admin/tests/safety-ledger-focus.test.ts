import { restoreLedgerFocus } from "../src/app/dashboard/safety/_components/records";
import { restoreMetricFocus } from "../src/app/dashboard/safety/_components/report";
import { reportQuery } from "../src/app/dashboard/safety/_components/safety";
import assert from "node:assert/strict";
import test from "node:test";

function ledger() {
  const body = {};
  const doc = { body, activeElement: body };
  function button(name: string, connected = true) {
    const element = {
      name,
      isConnected: connected,
      ownerDocument: doc,
      closest: () => null,
      focus() {
        doc.activeElement = element;
      },
    } as unknown as HTMLButtonElement;
    return element;
  }
  return { doc, button };
}

test("虚构台账联查退出优先回原入口，保留用户已选的焦点", () => {
  const { button, doc } = ledger();
  const title = button("虚构检查题名");
  const add = button("新增");
  const tab = button("安全生产检查");
  assert.equal(restoreLedgerFocus(title, false, add, tab), "done");
  assert.equal(doc.activeElement, title);
  const archive = button("原号档案");
  doc.activeElement = archive;
  assert.equal(restoreLedgerFocus(title, false, add, tab), "done");
  assert.equal(doc.activeElement, archive);
});

test("虚构周月报来源退出回原指标，已移到另一指标时保留选择", () => {
  const { button, doc } = ledger();
  const inspection = button("安全生产检查");
  const hazard = button("发现隐患");
  const month = reportQuery("2030-04", "", "");
  const week = reportQuery("2030-04", "2030-W14", "");
  restoreMetricFocus(inspection, month, month);
  assert.equal(doc.activeElement, inspection);
  doc.activeElement = doc.body;
  restoreMetricFocus(hazard, week, week);
  assert.equal(doc.activeElement, hazard);
  inspection.focus();
  restoreMetricFocus(hazard, week, week);
  assert.equal(doc.activeElement, inspection);
});

test("虚构检查台账重读后回新挂载的新增，无新增入口时回当前页签", () => {
  const { button, doc } = ledger();
  const previous = button("新增", false);
  const tab = button("安全生产检查");
  assert.equal(restoreLedgerFocus(previous, true, null, tab), "waiting");
  assert.equal(doc.activeElement, doc.body);
  const current = button("新增");
  assert.equal(restoreLedgerFocus(previous, false, current, tab), "done");
  assert.equal(doc.activeElement, current);
  doc.activeElement = doc.body;
  assert.equal(restoreLedgerFocus(previous, false, null, tab), "done");
  assert.equal(doc.activeElement, tab);
});
