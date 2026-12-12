import { allowedActions, type Task, type TaskAction, type TaskStatus } from "@/lib/power";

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
