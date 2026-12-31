import { choiceLabel } from "./shared";

export const statuses = { valid: "有效", due: "即将到期", expired: "已过期" };

type Organization = { department: string; project: string };

function organizationLabel(department: string, project: string) {
  return [
    department ? `部门${choiceLabel(department)}` : "全部部门",
    project ? `项目部${choiceLabel(project)}` : "全部项目部",
  ].join(" / ");
}

// 两组独立候选不能证明隶属。只把同一条在册记录中的部门和项目部配成一项。
export function organizationChoices(filters: { department: string[]; project: string[] }, records: Organization[]) {
  const departments = new Map(filters.department.map((name) => [name, new Set<string>()]));
  for (const { department, project } of records) {
    if (department && project) departments.get(department)?.add(project);
  }
  const choices: (Organization & { key: string; label: string })[] = [];
  function add(department: string, project: string) {
    choices.push({
      key: JSON.stringify([department, project]),
      label: organizationLabel(department, project),
      department,
      project,
    });
  }
  for (const [department, projects] of departments) {
    add(department, "");
    for (const project of [...projects].sort()) add(department, project);
  }
  for (const project of filters.project) add("", project);
  return choices;
}

export function certificateScope(query: URLSearchParams, personInTitle = false) {
  const parts: string[] = [];
  const department = query.get("department") ?? "";
  const project = query.get("project") ?? "";
  if (department || project) parts.push(organizationLabel(department, project));
  const category = query.get("category");
  if (category) parts.push(`证件类别${choiceLabel(category)}`);
  if (query.has("person")) parts.push("已筛选人员关键词");
  if (!personInTitle && query.has("personId")) parts.push("已限定人员编号");
  const status = query.get("status");
  if (status) parts.push(`复审状态${choiceLabel(statuses[status as keyof typeof statuses])}`);
  if (query.get("urgent") === "1") parts.push("7 天内复审");
  const from = query.get("reviewFrom");
  const to = query.get("reviewTo");
  if (from || to) parts.push(`复审日期 ${from || "不限"} 至 ${to || "不限"}`);
  return parts.join(" · ") || (personInTitle ? "" : "本站全部在册");
}
