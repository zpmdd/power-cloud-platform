import {
  type BusinessEntry,
  type BusinessView,
  businessEntries,
  businessHref,
  findBusiness,
} from "../_components/workspace/business";
import { ancestry, type Department } from "./organization";

// 目录序号按完整目录保留，过滤或收起时不重排。只读示例不参加菜单保存和授权。
export const groupOrder = {
  系统管理: 2,
  电站模型管理: 7,
  电量管理: 8,
  生产方案管理: 9,
  生产计划管理: 10,
  缺陷故障管理: 11,
  统计报表: 12,
  安全管理: 13,
};

export function catalogOrder(entry: BusinessEntry) {
  const first = ["系统管理", "统计报表", "安全管理"].includes(entry.group) ? 1 : 0;
  const peers = businessEntries.filter((item) => item.key !== "home" && item.group === entry.group);
  return first + peers.findIndex((item) => item.key === entry.key);
}

// 工作台按模块加载页面，模块内的不同业务仍使用各自的入口地址。
export function workspaceMenuLocation(entry: Exclude<BusinessEntry, { key: "home" }>, componentId?: string | null) {
  return {
    componentPath: `dashboard/${entry.section}/page`,
    componentId: componentId ?? entry.section,
    pageHref: businessHref(entry.key),
  };
}

export const sampleActions: Partial<Record<BusinessView, string[]>> = {
  users: ["用户查询", "用户新增", "用户修改", "用户删除", "用户导出", "用户导入", "重置密码"],
  roles: ["角色查询", "角色新增", "角色修改", "角色删除", "角色导出"],
  menus: ["菜单查询"],
  departments: ["部门查询", "部门新增", "部门修改", "部门删除"],
};

export function organizationView(view?: BusinessView) {
  const entry = view && findBusiness(view);
  const tab = entry?.section === "organization" ? entry.key : "users";
  return { tab, stationTab: tab === "grants" ? "trial" : "draft" };
}

export function departmentTree(departments: Department[], query: string, collapsed: string[]) {
  const term = query.trim().toLowerCase();
  const tree = departments.map((item) => ({
    item,
    parents: ancestry(departments, item),
    match: Boolean(term) && [item.name, item.id].some((value) => value.toLowerCase().includes(term)),
  }));
  const matches = tree.filter((node) => node.match);
  const ancestors = new Set(matches.flatMap((node) => node.parents));
  const visibleTree = term
    ? tree.filter(({ item, match }) => match || ancestors.has(item.id))
    : tree.filter(({ parents }) => !parents.some((id) => collapsed.includes(id)));
  return { term, tree, matches, ancestors, visibleTree };
}
