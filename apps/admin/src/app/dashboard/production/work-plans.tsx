import { type ReactNode, useState } from "react";

import { Info, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";

import { ListTools, RowInfo, useTableRows } from "../organization/list-tools";
import { PlanAction } from "../standards/plan-editor";
import type { Configuration } from "../standards/shared";
import { Filter, SearchField } from "./filters";
import { type DirectoryRow, planTypes } from "./plan-directory";
import { InspectionDetails } from "./plan-directory-actions";
import { instruction, type Plan } from "./production";

export function ExecutionItems({ plan, actions }: { plan?: Plan; actions?: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h3 className="panel-title">工作任务执行项</h3>
        {actions}
      </div>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label="工作任务执行项">
          <thead>
            <tr>
              <th>执行项描述</th>
              <th>填报类型</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {plan?.items.map((item) => (
              <tr key={item.id}>
                <td className="wrap-anywhere whitespace-pre-wrap">{item.label}</td>
                <td>{{ text: "文本", integer: "整数", choice: "单选" }[item.type]}</td>
                <td>
                  <RowInfo label={`填报要求 · ${item.label}`} icon={<Info />}>
                    {instruction(item)}
                  </RowInfo>
                </td>
              </tr>
            ))}
            {!plan?.items.length && (
              <tr>
                <td colSpan={3} className="text-muted-foreground text-center">
                  暂无数据
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Props = {
  items: boolean;
  plans: Plan[];
  rows: DirectoryRow[];
  planType: string;
  filterType: (value: string) => void;
  allowInspection: boolean;
  canCreateInspection: boolean;
  notice: string;
  active?: Plan;
  select: (id: string) => void;
  query: string;
  search: (value: string) => void;
  planId: string;
  filterPlan: (id: string) => void;
  reset: () => void;
  edit?: (plan?: Plan) => void;
  refresh: () => void;
  actions?: ReactNode;
};

export function WorkPlans({
  items,
  plans,
  rows,
  planType,
  filterType,
  allowInspection,
  canCreateInspection,
  notice,
  active,
  select,
  query,
  search,
  planId,
  filterPlan,
  reset,
  edit,
  refresh,
  actions,
}: Props) {
  const [preview, setPreview] = useState<Configuration>();
  const [checked, setChecked] = useState<string[]>([]);
  const { visible, first, pager } = useTableRows(rows, {});
  const shown = items ? rows : visible;
  const all = !!shown.length && shown.every((row) => checked.includes(row.key));
  const single = checked.length === 1 ? rows.find((row) => row.key === checked[0]) : undefined;
  const label = items ? "工作任务列表" : "生产计划方案";
  const createInspection = canCreateInspection && planType !== "production";
  function view(row: DirectoryRow) {
    select(row.type === "production" ? row.plan.id : "");
    if (row.type === "inspection") setPreview(row.plan);
  }
  function restart() {
    first();
    setChecked([]);
  }
  return (
    <div className={items ? "grid min-w-0 @4xl:grid-cols-[2fr_1fr]" : ""}>
      <section className="min-w-0">
        <ListTools
          label={label}
          summary={items ? `${plans.find((p) => p.id === planId)?.name ?? "全部方案"} — 工作任务列表` : label}
          filtering={Boolean(query || planId || planType)}
          refresh={refresh}
          onSearch={first}
          reset={() => {
            restart();
            reset();
          }}
          actions={
            <>
              {edit && planType !== "inspection" && (
                <Button size="sm" onClick={() => edit()}>
                  <Plus />
                  {items ? "新增方案及任务" : "新增生产方案"}
                </Button>
              )}
              {createInspection && <PlanAction saved={refresh} reload={refresh} />}
              {single?.type === "inspection" && (
                <PlanAction key={single.key} id={single.plan.id} saved={refresh} reload={refresh} />
              )}
              {edit && planType !== "inspection" && single?.type !== "inspection" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!single}
                  onClick={() => {
                    if (single) edit(single.plan);
                  }}
                >
                  <PencilLine />
                  修改
                </Button>
              )}
              {actions}
              {!!checked.length && (
                <Button size="sm" variant="ghost" onClick={() => setChecked([])}>
                  清空已选 {checked.length} 项
                </Button>
              )}
            </>
          }
        >
          {items && (
            <Filter
              label="生产计划方案"
              quoteNames
              options={plans.map((p) => [p.id, p.name] as [string, string])}
              value={planId}
              change={(id) => {
                restart();
                filterPlan(id);
              }}
            />
          )}
          <span className="text-sm">{items ? "任务内容" : "计划名称"}</span>
          <SearchField
            value={query}
            placeholder={items ? "输入任务内容" : "请输入计划名称"}
            change={(value) => {
              restart();
              search(value);
            }}
          />
          {!items && (
            <>
              <span className="text-sm">计划类型</span>
              <Filter
                label="计划类型"
                value={planType}
                options={allowInspection ? planTypes : { production: planTypes.production }}
                change={(value) => {
                  restart();
                  filterType(value);
                }}
              />
            </>
          )}
        </ListTools>
        {notice && (
          <p role="status" className="px-4 py-2 text-sm">
            {notice}
          </p>
        )}
        <div className="max-h-[55dvh] overflow-auto">
          <table className="data-table" aria-label={label}>
            <thead className="bg-card sticky top-0 z-10">
              <tr>
                <th className="w-9">
                  <input
                    type="checkbox"
                    aria-label="全选本页"
                    disabled={!shown.length}
                    checked={all}
                    ref={(node) => {
                      if (node) node.indeterminate = !all && shown.some((row) => checked.includes(row.key));
                    }}
                    onChange={(e) => {
                      const rest = checked.filter((id) => !shown.some((row) => row.key === id));
                      setChecked(e.target.checked ? [...rest, ...shown.map((row) => row.key)] : rest);
                    }}
                  />
                </th>
                {items ? (
                  <>
                    <th>任务类别</th>
                    <th>任务描述</th>
                    <th>执行周期</th>
                    <th>执行月份</th>
                  </>
                ) : (
                  <>
                    <th>计划名称</th>
                    <th>计划类型</th>
                    <th>计划描述</th>
                  </>
                )}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.key} className={row.plan === active ? "bg-(--series-primary)/5" : ""}>
                  <td>
                    <input
                      type="checkbox"
                      checked={checked.includes(row.key)}
                      aria-label={`选择 ${planTypes[row.type]} · ${row.plan.name} · ${row.plan.id}`}
                      onChange={(e) => {
                        setChecked(e.target.checked ? [...checked, row.key] : checked.filter((id) => id !== row.key));
                        if (e.target.checked) select(row.type === "production" ? row.plan.id : "");
                      }}
                    />
                  </td>
                  {items && row.type === "production" && (
                    <td className="wrap-anywhere whitespace-pre-wrap">{row.plan.category}</td>
                  )}
                  <td className="wrap-anywhere whitespace-pre-wrap">
                    <button
                      type="button"
                      className="text-left font-medium text-(--series-primary) hover:underline"
                      aria-pressed={row.type === "production" ? active === row.plan : undefined}
                      onClick={() => view(row)}
                    >
                      {items && row.type === "production" ? row.plan.title : row.plan.name}
                    </button>
                    {items && row.type === "production" && (
                      <RowInfo label={row.plan.name} icon={<Info />}>
                        {row.plan.description || "暂无说明"}
                      </RowInfo>
                    )}
                    {items && !planId && <p className="text-muted-foreground text-xs">{row.plan.name}</p>}
                    {!items && (
                      <p className="text-muted-foreground text-xs">
                        {row.plan.id} · {row.plan.version ? `V${row.plan.version}` : "旧版未标版本"}
                      </p>
                    )}
                  </td>
                  {items && row.type === "production" ? (
                    <>
                      <td>{row.plan.cycle}</td>
                      <td>{row.plan.months.join("、")}</td>
                    </>
                  ) : (
                    <>
                      <td>
                        {planTypes[row.type]}
                        {row.type === "inspection" && (
                          <p className="text-muted-foreground text-xs">{row.plan.enabled ? "启用" : "停用"}</p>
                        )}
                      </td>
                      <td className="wrap-anywhere whitespace-pre-wrap">
                        {row.type === "production" ? row.plan.description || "—" : "—"}
                      </td>
                    </>
                  )}
                  <td>
                    {row.type === "production" && edit ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`修改 ${row.plan.name}`}
                        onClick={() => edit(row.plan)}
                      >
                        <PencilLine />
                      </Button>
                    ) : (
                      <Button variant="link" size="sm" onClick={() => view(row)}>
                        查看
                      </Button>
                    )}
                    {row.type === "inspection" && <PlanAction id={row.plan.id} saved={refresh} reload={refresh} />}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={items ? 6 : 5} className="text-muted-foreground text-center">
                    {notice ? "当前暂无可显示的记录，请核对目录提示。" : "暂无数据"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!items && pager}
        <p className="text-muted-foreground px-4 py-2 text-xs">
          {items
            ? "每个生产方案对应一项当前任务。执行月份为允许开始的月份，已派工单详见下方记录。"
            : "导出包含全部匹配方案。生产与巡检分开配置、下达。"}
          {allowInspection && " 巡检仅列已保存版本，关联工作计划见详情，巡检方案没有独立描述。"}
        </p>
      </section>
      {allowInspection && preview && <InspectionDetails plan={preview} close={() => setPreview(undefined)} />}
      {items && (
        <div className="border-t @4xl:border-t-0 @4xl:border-l">
          <ExecutionItems plan={active} />
        </div>
      )}
    </div>
  );
}
