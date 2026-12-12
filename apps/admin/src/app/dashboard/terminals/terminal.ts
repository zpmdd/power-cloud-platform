export const taskNames = { inspection: "巡检任务", production: "生产任务" };
export const statusNames = { enabled: "启用", disabled: "停用" };
export const endReasons = { replaced: "换绑", unbound: "主动解绑", disabled: "停用解绑" };

export type Person = { id: string; name: string };
export type Binding = {
  personId: string;
  personName: string;
  boundAt: string;
  boundVersion: number;
  endedAt: string | null;
  endVersion: number | null;
  endReason: keyof typeof endReasons | null;
};

export type TerminalRow = {
  id: string;
  stationId: string;
  code: string;
  name: string;
  taskType: keyof typeof taskNames;
  status: keyof typeof statusNames;
  version: number;
  updatedAt: string;
  codeConflict?: boolean;
  boundPerson?: Person | null;
};

export type Terminal = TerminalRow & { createdAt: string; note: string; bindingHistory?: Binding[] };

export type Panel =
  | { view: "create" }
  | { view: "detail" | "edit"; id: string }
  | { view: "status" | "binding"; row: TerminalRow };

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
