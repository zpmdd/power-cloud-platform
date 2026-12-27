import { renderToStaticMarkup } from "react-dom/server";

import { StatisticsChoice } from "../src/app/dashboard/assets/station-comparison";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构设备统计筛选保留字段名，选中后显示原值，恢复全部后显示选择提示", () => {
  for (const [label, prompt, id, name] of [
    ["能源类型", "请选择能源类型", "虚构能源", "虚构能源"],
    ["业主", "请选择业主", "虚构业主", "虚构业主"],
    ["电站名称", "请选择", "S1", "虚构电站 · S1"],
  ]) {
    let value = "";
    const filter = () =>
      StatisticsChoice({
        label,
        value,
        options: [[id, name]],
        change: (next) => {
          value = next;
        },
      });
    const initial = filter();
    const html = renderToStaticMarkup(initial);
    assert.ok(html.includes(`aria-label="${label}"`));
    assert.ok(html.includes(`title="全部${label}"`));
    assert.equal(html.replace(/<[^>]*>/g, ""), label + prompt);

    initial.props.onValueChange(`v${id}`);
    assert.equal(value, id);
    const selected = filter();
    assert.equal(renderToStaticMarkup(selected).replace(/<[^>]*>/g, ""), label + name);

    selected.props.onValueChange(initial.props.value);
    assert.equal(value, "");
    assert.equal(renderToStaticMarkup(filter()), html);
  }
});
