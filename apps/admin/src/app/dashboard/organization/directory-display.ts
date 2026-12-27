import { timestamp } from "@/lib/power";

export function registrationTime(at?: string) {
  return at && Number.isFinite(Date.parse(at)) ? timestamp(at) : "";
}

export function menuCreationTime(node?: object) {
  const at = node && "createdAt" in node ? node.createdAt : undefined;
  if (typeof at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(at)) return "—";
  return registrationTime(at) || "—";
}

// 仅放行虚构目录内置称呼。自填名称可能含个人资料，不能直接写入清单。
const sampleLabels = new Set([
  "日报填报员",
  "巡检主管",
  "运行观察员",
  "报表导出员",
  "巡检审核员",
  "资产管理员",
  "组织维护员",
  "原值守岗",
  "生产任务执行员",
  "生产任务审核员",
]);

export function localDirectoryCsv(rows: readonly { name: string; assignable: boolean }[], showStatus: boolean) {
  const header = showStatus ? "角色名称（本地虚构）,分配状态" : "角色名称（本地虚构）";
  const lines = rows
    .filter(({ name }) => sampleLabels.has(name))
    .map(({ name, assignable }) => (showStatus ? `${name},${assignable ? "启用" : "停用"}` : name));
  return { count: lines.length, csv: `\uFEFF${[header, ...lines].join("\r\n")}\r\n` };
}
