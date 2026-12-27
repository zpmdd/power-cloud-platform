import { monthQualification } from "../src/app/dashboard/work/home/overview";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构月度合格摘录区分零条合格和没有登记", () => {
  const month = "2027-07";
  const byStatus = { reported: 1, submitted: 0, returned: 0, archived: 2 };
  const results = [
    { month, completed: 2, recorded: 1, qualified: 0 },
    { month, completed: 2, recorded: 0, qualified: null },
  ];
  for (const result of results) {
    const summary = { byStatus, total: 3, monthQualification: result };
    assert.deepEqual(monthQualification(summary, month), result);
  }
});
