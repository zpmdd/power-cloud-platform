import { parse } from "postcss";

import { THEME_PRESET_OPTIONS } from "../src/lib/preferences/theme";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function stylesheet(path: string) {
  return parse(readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"));
}

test("三个主题仅替换同一组颜色，设置入口与实际主色一致", () => {
  const palettes = THEME_PRESET_OPTIONS.map(({ value, primary }) => {
    const colors = new Map<string, string>();
    stylesheet(`styles/presets/${value}.css`).walkDecls(({ prop, value: color }) => {
      assert.match(prop, /^--/);
      assert.match(color, /^#[0-9a-f]{6}$/i, `${value} / ${prop}`);
      colors.set(prop, color);
    });
    assert.equal(colors.get("--primary"), primary);
    return new Set(colors.keys());
  });
  for (const palette of palettes) assert.deepEqual(palette, palettes[0]);
});

test("侧栏、页签、表格和弹层共用同一套布局与尺寸", () => {
  const globals = stylesheet("app/globals.css");
  const sizes = new Map<string, string>();
  globals.walkDecls(/^--(radius|work-row-height)$/, ({ prop, value }) => {
    sizes.set(prop, value);
  });
  assert.equal(sizes.get("--radius"), "6px");
  assert.equal(sizes.get("--work-row-height"), "48px");

  const frame = ["dashboard.css", "sidebar/sidebar.module.css", "workspace/frame.css"];
  for (const css of [globals, ...frame.map((path) => stylesheet(`app/dashboard/_components/${path}`))]) {
    css.walkRules(({ selector }) => {
      assert.doesNotMatch(selector, /data-theme-(?:preset|mode)|\.dark\b/);
    });
  }
});
