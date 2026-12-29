import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ProfileActions, ProfileOverview } from "../src/app/dashboard/organization/users";
import { TooltipProvider } from "../src/components/ui/tooltip";
import assert from "node:assert/strict";
import test from "node:test";

test("虚构人员档案总览显示所选档案号、主部门、角色及停用说明", () => {
  const html = renderToStaticMarkup(
    createElement(ProfileOverview, {
      user: {
        id: "DEMO-PROFILE",
        name: "虚构成员",
        enabled: true,
        primaryDepartmentId: "DEMO-TEAM",
        otherDepartmentIds: [],
        roleIds: ["DEMO-ROLE"],
      },
      data: {
        departments: [{ id: "DEMO-TEAM", name: "虚构班组", code: "TEAM", parentId: null, kind: "班组", enabled: true }],
        roles: [
          {
            id: "DEMO-ROLE",
            name: "虚构值班岗",
            code: "DUTY",
            scope: "SELF",
            departmentIds: [],
            assignable: true,
            createdAt: "",
            permissions: [],
          },
        ],
        menus: [],
      },
    }),
  );
  assert.match(html, /虚构成员（档案号 DEMO-PROFILE）/);
  assert.match(html, /主部门 · 虚构班组/);
  assert.match(html, /档案角色 · 虚构值班岗/);
  assert.match(html, /停用档案会保留历史、角色分配和原有关联/);
});

test("虚构人员档案同行三个浮签复用原按钮与总览触发器", () => {
  const actions = createElement(ProfileActions, {
    user: {
      id: "DEMO-PROFILE",
      name: "虚构成员",
      enabled: true,
      primaryDepartmentId: "DEMO-TEAM",
      otherDepartmentIds: [],
      roleIds: [],
    },
    data: {
      departments: [{ id: "DEMO-TEAM", name: "虚构班组", code: "TEAM", parentId: null, kind: "班组", enabled: true }],
      roles: [],
      menus: [],
    },
    editable: true,
    open: () => undefined,
  });
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, actions));
  const buttons = html.match(/<button\b[^>]*>/g) ?? [];
  assert.equal(buttons.length, 3);
  for (const button of buttons) {
    assert.match(button, /data-slot="tooltip-trigger"/);
    assert.doesNotMatch(button, /\stitle=/);
  }
  assert.match(buttons[0], /aria-label="虚构成员的档案与角色 · DEMO-PROFILE"/);
  assert.match(buttons[1], /aria-label="为虚构成员（DEMO-PROFILE）分配角色，仅供试算"/);
  assert.match(buttons[1], /aria-haspopup="dialog"/);
  assert.match(buttons[2], /aria-label="虚构成员（DEMO-PROFILE）的档案说明与用户角色菜单总览"/);
  assert.match(buttons[2], /aria-expanded="false"/);
});
