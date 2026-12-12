export const taskNames = { inspection: "巡检任务", production: "生产任务" };
export const statusNames = { enabled: "启用", disabled: "停用" };

export type TerminalRow = {
  id: string;
  stationId: string;
  code: string;
  name: string;
  taskType: keyof typeof taskNames;
  status: keyof typeof statusNames;
  version: number;
  updatedAt: string;
};

export type Terminal = TerminalRow & { createdAt: string; note: string };

export type Panel = { view: "create" } | { view: "detail" | "edit"; id: string } | { view: "status"; row: TerminalRow };

export const initial = { code: "", name: "", taskType: "all", status: "all" };

export function queryFor(filters: typeof initial) {
  const params = new URLSearchParams();
  if (filters.code.trim()) params.set("code", filters.code.trim());
  if (filters.name.trim()) params.set("name", filters.name.trim());
  if (filters.taskType !== "all") params.set("taskType", filters.taskType);
  if (filters.status !== "all") params.set("status", filters.status);
  const query = params.toString();
  return query ? `?${query}` : "";
}
