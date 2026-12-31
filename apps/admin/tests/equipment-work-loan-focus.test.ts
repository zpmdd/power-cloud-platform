import { focusLoanEntry } from "../src/app/dashboard/equipment/tool-loans";
import assert from "node:assert/strict";
import test from "node:test";

function ledger() {
  const body = {};
  const doc = { body, activeElement: body };
  function button(label: string) {
    return {
      label,
      isConnected: true,
      ownerDocument: doc,
      closest: () => null,
      focus() {
        doc.activeElement = this;
      },
    };
  }
  const records = button("领还记录");
  function row(toolId: string, action?: string) {
    const view = button(`查看 ${toolId}`);
    const loan = action && button(`${action} ${toolId}`);
    return {
      dataset: { toolId },
      view,
      loan,
      querySelector: (selector: string) => {
        if (selector === "[data-loan-action]") return loan;
        if (selector === "[data-tool-view]") return view;
        return null;
      },
    };
  }
  function reload(...rows: ReturnType<typeof row>[]) {
    const list = {
      querySelectorAll: (selector: string) => (selector === "tr[data-tool-id]" ? rows : []),
      closest: (selector: string) =>
        selector === '[role="tabpanel"]'
          ? { querySelector: (name: string) => (name === "[data-loan-records]" ? records : null) }
          : null,
    };
    focusLoanEntry(list as unknown as HTMLElement, "虚构乙");
  }
  return { doc, body, records, row, reload };
}

test("虚构领用和归还后按工具标识找到重读后的新动作，行次可变", () => {
  const { doc, body, row, reload } = ledger();
  const other = row("虚构甲", "归还");
  const borrowed = row("虚构乙", "归还");
  reload(other, borrowed);
  assert.equal(doc.activeElement, borrowed.loan);
  doc.activeElement = body;
  const returned = row("虚构乙", "领用");
  reload(returned, other);
  assert.equal(doc.activeElement, returned.loan);
});

test("归还后同件不可领用则回查看，筛选移除该行才回本页领还记录", () => {
  const { doc, body, records, row, reload } = ledger();
  const blocked = row("虚构乙");
  reload(blocked);
  assert.equal(doc.activeElement, blocked.view);
  doc.activeElement = body;
  reload(row("虚构甲", "领用"));
  assert.equal(doc.activeElement, records);
});

test("重读期间已主动选择其他入口时保留焦点", () => {
  const { doc, records, row, reload } = ledger();
  records.focus();
  reload(row("虚构乙", "归还"));
  assert.equal(doc.activeElement, records);
});
