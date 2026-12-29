import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";

import { ProfileOverview } from "../src/app/dashboard/organization/users";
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
