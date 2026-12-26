import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { NavigationSidebar } from "../src/components/navigation-sidebar";
import { SidebarProvider, SidebarTrigger } from "../src/components/ui/sidebar";
import assert from "node:assert/strict";
import test from "node:test";

test("桌面首次渲染仅移出画面的侧栏不可聚焦，开关状态与展开偏好一致", () => {
  for (const collapsible of ["offcanvas", "icon"] as const) {
    for (const open of [true, false]) {
      const html = renderToStaticMarkup(
        createElement(
          SidebarProvider,
          { open },
          createElement(
            NavigationSidebar,
            { label: "示例导航（虚构）", collapsible },
            createElement("button", { type: "button" }, "示例"),
          ),
          createElement(SidebarTrigger, { "aria-label": "切换侧栏" }),
        ),
      );
      const sidebar = html.match(/<div [^>]*data-slot="sidebar"[^>]*>/)?.[0] ?? "";
      const trigger = html.match(/<button [^>]*data-slot="sidebar-trigger"[^>]*>/)?.[0] ?? "";
      assert.equal(sidebar.includes(" inert="), !open && collapsible === "offcanvas");
      assert.ok(trigger.includes(`aria-expanded="${open}"`));
    }
  }
});
