import { type ReactNode, useState } from "react";

import { Info, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";

import { ListTools, RowInfo, useTableRows } from "../organization/list-tools";
import { Filter, SearchField } from "./filters";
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
  rows: Plan[];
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
  const [checked, setChecked] = useState<string[]>([]);
  const { visible, first, pager } = useTableRows(rows, {});
  const shown = items ? rows : visible;
  const all = !!shown.length && shown.every((row) => checked.includes(row.id));
  const single = checked.length === 1 ? rows.find((row) => row.id === checked[0]) : undefined;
  const label = items ? "工作任务列表" : "生产计划方案";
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
          filtering={Boolean(query || planId)}
          refresh={refresh}
          onSearch={first}
          reset={() => {
            restart();
            reset();
          }}
          actions={
            <>
              {edit && (
                <>
                  <Button size="sm" onClick={() => edit()}>
                    <Plus />
                    {items ? "新增方案及任务" : "新增"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!single}
                    onClick={() => {
                      if (single) edit(single);
                    }}
                  >
                    <PencilLine />
                    修改
                  </Button>
                </>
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
            placeholder={items ? "输入任务内容" : "搜索计划名称、任务或说明"}
            change={(value) => {
              restart();
              search(value);
            }}
          />
        </ListTools>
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
                      if (node) node.indeterminate = !all && shown.some((row) => checked.includes(row.id));
                    }}
                    onChange={(e) => {
                      const rest = checked.filter((id) => !shown.some((row) => row.id === id));
                      setChecked(e.target.checked ? [...rest, ...shown.map((row) => row.id)] : rest);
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
                <tr key={row.id} className={row === active ? "bg-(--series-primary)/5" : ""}>
                  <td>
                    <input
                      type="checkbox"
                      checked={checked.includes(row.id)}
                      aria-label={`选择 ${row.name} · ${row.id}`}
                      onChange={(e) => {
                        setChecked(e.target.checked ? [...checked, row.id] : checked.filter((id) => id !== row.id));
                        if (e.target.checked) select(row.id);
                      }}
                    />
                  </td>
                  {items && <td className="wrap-anywhere whitespace-pre-wrap">{row.category}</td>}
                  <td className="wrap-anywhere whitespace-pre-wrap">
                    <button
                      type="button"
                      className="text-left font-medium text-(--series-primary) hover:underline"
                      aria-pressed={active === row}
                      onClick={() => select(row.id)}
                    >
                      {items ? row.title : row.name}
                    </button>
                    {items && (
                      <RowInfo label={row.name} icon={<Info />}>
                        {row.description || "暂无说明"}
                      </RowInfo>
                    )}
                    {items && !planId && <p className="text-muted-foreground text-xs">{row.name}</p>}
                  </td>
                  {items ? (
                    <>
                      <td>{row.cycle}</td>
                      <td>{row.months.join("、")}</td>
                    </>
                  ) : (
                    <>
                      <td>生产任务</td>
                      <td className="wrap-anywhere whitespace-pre-wrap">{row.description || "—"}</td>
                    </>
                  )}
                  <td>
                    {edit ? (
                      <Button size="icon-sm" variant="ghost" aria-label={`修改 ${row.name}`} onClick={() => edit(row)}>
                        <PencilLine />
                      </Button>
                    ) : (
                      <Button variant="link" size="sm" onClick={() => select(row.id)}>
                        查看
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={items ? 6 : 5} className="text-muted-foreground text-center">
                    暂无数据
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
            : "本站生产任务方案，导出包含全部匹配项。巡检方案单独管理。"}
        </p>
      </section>
      {items && (
        <div className="border-t @4xl:border-t-0 @4xl:border-l">
          <ExecutionItems plan={active} />
        </div>
      )}
    </div>
  );
}
