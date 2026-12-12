import { allowedActions, type InspectionItem, type Task, type TaskAction, type TaskStatus } from "@/lib/power";

const afterAction: Record<TaskAction, TaskStatus> = {
  submit: "submitted",
  return: "returned",
  archive: "archived",
};

type HistorySource = Pick<Task, "historyIncomplete" | "version" | "status"> & {
  history?: (Task["history"][number] | null)[] | null;
};

// 旧服务可能直接返回残缺的历史。计划、答案、照片等可选资料不参与流转校验。
export function hasTaskHistory({ historyIncomplete, history, version, status }: HistorySource) {
  if (historyIncomplete || !Array.isArray(history) || !history.length || history.length !== version) return false;

  let state: TaskStatus | undefined;
  for (const event of history) {
    if (
      typeof event?.note !== "string" ||
      typeof event.at !== "string" ||
      event.at.length < 16 ||
      !Number.isFinite(Date.parse(event.at))
    )
      return false;
    if (!state) {
      if (event.action !== "assign" || event.role !== "operator") return false;
      state = "assigned";
    } else {
      if (event.action === "assign" || !allowedActions(event.role, state).includes(event.action)) return false;
      state = afterAction[event.action];
    }
  }
  return state === status;
}

type ItemSource = Pick<Task, "itemsIncomplete" | "planVersion"> & {
  inspectionItems?: (InspectionItem | null)[] | null;
};

// 早期文字单没有方案版本。带版本的单据必须能还原派发时的检查项。
export function hasTaskItems(task: ItemSource) {
  if (task.itemsIncomplete) return false;
  const items = task.inspectionItems;
  if (items == null || (Array.isArray(items) && !items.length)) return !("planVersion" in task);
  if (!Array.isArray(items)) return false;
  const ids = new Set<string>();
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)) return false;
    if (typeof item.name !== "string" || !item.name.trim()) return false;
    if (item.inputType === "choice" || item.inputType === "multiChoice") {
      if (!Array.isArray(item.options) || !item.options.length || !item.options.every((o) => typeof o === "string"))
        return false;
    } else if (item.inputType !== "text" && item.inputType !== "number") return false;
    ids.add(item.id);
  }
  return true;
}

export type TaskIssue = { historyIncomplete: boolean; itemsIncomplete: boolean; reason: string };

export function taskIssue(task: Task): TaskIssue | undefined {
  const historyIncomplete = !hasTaskHistory(task);
  const itemsIncomplete = !hasTaskItems(task);
  if (!historyIncomplete && !itemsIncomplete) return;
  const fields = [];
  if (historyIncomplete) fields.push("流转记录");
  if (itemsIncomplete) fields.push("巡检项目资料");
  return { historyIncomplete, itemsIncomplete, reason: `${fields.join("和")}不完整` };
}
