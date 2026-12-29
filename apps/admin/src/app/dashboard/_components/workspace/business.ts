// 不同业务可共用同一模块。独立地址让切换页签、返回和刷新仍定位到原来的业务。
export const businessEntries = [
  { key: "home", title: "首页", section: "home", group: "" },
  { key: "users", title: "用户管理", section: "organization", group: "系统管理" },
  { key: "roles", title: "角色管理", section: "organization", group: "系统管理" },
  { key: "menus", title: "菜单管理", section: "organization", group: "系统管理" },
  { key: "departments", title: "部门管理", section: "organization", group: "系统管理" },
  { key: "operations", title: "设备运维中心", section: "assets", group: "" },
  { key: "knowledge", title: "缺陷知识中心", section: "knowledge", group: "" },
  { key: "exchange", title: "采集与共享", section: "records", group: "" },
  { key: "stations", title: "电站管理", section: "stations", group: "电站模型管理" },
  { key: "models", title: "设备型号", section: "assets", group: "电站模型管理" },
  { key: "devices", title: "设备台账", section: "devices", group: "电站模型管理" },
  { key: "classifications", title: "设备模型分类", section: "assets", group: "电站模型管理" },
  { key: "positions", title: "设备位置标注", section: "assets", group: "电站模型管理" },
  { key: "grants", title: "电站授权", section: "organization", group: "电站模型管理" },
  { key: "terminals", title: "PAD终端", section: "terminals", group: "电站模型管理" },
  { key: "daily", title: "生产日报", section: "daily", group: "电量管理" },
  { key: "generation-plan", title: "发电计划", section: "metering", group: "电量管理" },
  { key: "assessments", title: "两个细则管理", section: "assessments", group: "电量管理" },
  { key: "production-plans", title: "生产计划方案", section: "production", group: "生产方案管理" },
  { key: "production-items", title: "生产方案", section: "production", group: "生产方案管理" },
  { key: "standards", title: "巡检标准", section: "standards", group: "生产方案管理" },
  { key: "inspection-plans", title: "巡检方案", section: "plans", group: "生产方案管理" },
  { key: "dispatch", title: "工作任务下达", section: "production", group: "生产方案管理" },
  { key: "production-create", title: "生产任务新建", section: "production", group: "生产计划管理" },
  { key: "inspection-create", title: "巡检任务新建", section: "plans", group: "生产计划管理" },
  { key: "production-review", title: "生产任务审核", section: "production", group: "生产计划管理" },
  { key: "inspection-review", title: "巡检任务审核", section: "tasks", group: "生产计划管理" },
  { key: "production-execute", title: "生产任务执行", section: "production", group: "生产计划管理" },
  { key: "production-maintain", title: "生产任务维护", section: "production", group: "生产计划管理" },
  { key: "inspection-maintain", title: "巡检任务维护", section: "tasks", group: "生产计划管理" },
  { key: "defects", title: "缺陷故障管理", section: "defects", group: "缺陷故障管理" },
  { key: "resolution-review", title: "消缺审核", section: "defects", group: "缺陷故障管理" },
  { key: "defect-categories", title: "缺陷故障类别", section: "defects", group: "缺陷故障管理" },
  { key: "shared-cases", title: "缺陷共享管理", section: "knowledge", group: "缺陷故障管理" },
  { key: "generation-month", title: "生产电量月度统计", section: "reports", group: "统计报表" },
  { key: "generation-year", title: "生产电量年度统计", section: "reports", group: "统计报表" },
  { key: "asset-statistics", title: "设备台账统计", section: "assets", group: "统计报表" },
  { key: "defect-statistics", title: "缺陷统计", section: "defects", group: "统计报表" },
  { key: "execution", title: "任务执行情况统计", section: "inspections", group: "统计报表" },
  { key: "monthly-analysis", title: "月度电量分析统计", section: "reports", group: "统计报表" },
  { key: "safety-week", title: "安全管理周报", section: "safety", group: "统计报表" },
  { key: "safety-month", title: "安全管理月报", section: "safety", group: "统计报表" },
  { key: "certificate-statistics", title: "持证情况统计", section: "training", group: "统计报表" },
  { key: "grid-statistics", title: "上网电量统计", section: "reports", group: "统计报表" },
  { key: "owner-comparison", title: "业主电量对照", section: "reports", group: "统计报表" },
  { key: "safety-checks", title: "安全生产检查", section: "safety", group: "安全管理" },
  { key: "incidents", title: "不安全事件", section: "equipment", group: "安全管理" },
  { key: "hazards", title: "隐患排查治理", section: "safety", group: "安全管理" },
  { key: "tickets", title: "两票管理", section: "tickets", group: "安全管理" },
  { key: "tools", title: "安全工器具管理", section: "equipment", group: "安全管理" },
  { key: "check-items", title: "其他检查项维护", section: "checklists", group: "安全管理" },
  { key: "monthly-checks", title: "月度检查填报", section: "checklists", group: "安全管理" },
  { key: "training", title: "培训工作填报", section: "training", group: "安全管理" },
  { key: "certificates", title: "安全持证管理", section: "training", group: "安全管理" },
] as const;

export type BusinessEntry = (typeof businessEntries)[number];
export type BusinessView = BusinessEntry["key"];

export function businessHref(key: BusinessView) {
  return `/dashboard/work/${key}`;
}

export const homeHref = businessHref("home");

export function findBusiness(key: string) {
  return businessEntries.find((entry) => entry.key === key);
}
export function productionTab(view?: BusinessView) {
  if (view === "production-review") return "review";
  if (view === "production-execute") return "execute";
  if (view === "production-maintain") return "history";
  return view && findBusiness(view)?.section === "production" ? "plans" : "";
}
