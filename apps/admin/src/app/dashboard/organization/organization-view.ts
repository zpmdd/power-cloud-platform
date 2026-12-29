import { sidebarSections } from "../_components/sidebar/sidebar-sections";
import { type BusinessEntry, type BusinessView, businessHref, findBusiness } from "../_components/workspace/business";
import { type Page, type PageGroup, pathOf } from "../_components/workspace/navigation";
import type { LayoutNode } from "./menu-navigation";
import { ancestry, type Department } from "./organization";

// 工作台按模块加载页面，模块内的不同业务仍使用各自的入口地址。
export function workspaceMenuLocation(entry: BusinessEntry, componentId?: string | null) {
  return {
    componentPath: entry.key === "home" ? "dashboard/work/home" : `dashboard/${entry.section}/page`,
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

function menuSource(page: Page, nodes: LayoutNode[]) {
  const route = pathOf(page.url);
  const entry = route.startsWith("/dashboard/work/") ? findBusiness(route.slice("/dashboard/work/".length)) : undefined;
  const component = entry ? `${entry.section}/${entry.key}` : page.id;
  const node =
    nodes.find((item) => item.component === component) ?? (entry && nodes.find((item) => item.component === entry.key));
  const location = entry
    ? workspaceMenuLocation(entry, node?.component)
    : {
        componentPath: `${route.slice(1)}/page`,
        componentId: page.id,
        pageHref: page.url,
      };
  const key =
    entry?.key ?? (component.startsWith("organization/") && findBusiness(component.slice("organization/".length))?.key);
  return {
    ...location,
    title: page.title,
    formerTitle: page.formerTitle,
    node,
    actions: Object.entries(node?.actions ?? {}),
    examples: node && key ? (sampleActions[key] ?? []) : [],
    samplePlan: entry?.key === "inspection-plans",
  };
}

// 只使用左栏当前可见的入口。旧模块和周期视图归到对应页面，不参与同级排序。
export function workspaceCatalog(groups: PageGroup[], nodes: LayoutNode[]) {
  const { home, roots } = sidebarSections(groups);
  function describe(page: Page, order: number, alternates: Page[] = []) {
    const primary = menuSource(page, nodes);
    // 同一方案节点在新旧地址下只计一次。
    const sources = [
      primary,
      ...alternates
        .filter((item) => item.alternateOf === page.id)
        .map((item) =>
          menuSource(
            item,
            nodes.filter((node) => node !== primary.node),
          ),
        ),
    ];
    return { id: page.id, name: page.title, icon: page.icon, order, sources };
  }
  return {
    home: home && describe(home, 0),
    groups: roots.map(({ id, label, children }, i) => {
      const alternates = groups.find((group) => group.id === id)?.alternates;
      return {
        id,
        name: label,
        order: i + 1,
        pages: children.map((page, index) => describe(page, index + 1, alternates)),
      };
    }),
  };
}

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
