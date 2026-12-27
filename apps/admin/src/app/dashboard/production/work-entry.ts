import { type BusinessView, productionTab } from "../_components/workspace/business";

export function initialWorkTab(entry?: BusinessView) {
  if (entry === "production-create") return "create";
  if (entry === "dispatch") return "dispatch";
  return productionTab(entry);
}

export function initialWorkYear(entry: BusinessView | undefined, mode: string, month: string) {
  return (entry === "production-create" && mode === "create") || (entry === "production-maintain" && mode === "history")
    ? month.slice(0, 4)
    : "";
}

export function selectPage<T extends { id: string }>(selected: T[], page: T[], check: boolean) {
  const ids = new Set(page.map((row) => row.id));
  const keep = selected.filter((row) => !ids.has(row.id));
  return check ? [...keep, ...page] : keep;
}
