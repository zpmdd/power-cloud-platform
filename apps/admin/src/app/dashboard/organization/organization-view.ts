import { type BusinessView, findBusiness } from "../_components/workspace/business";
import { ancestry, type Department } from "./organization";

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
