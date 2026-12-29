import { useState } from "react";

import { History, PencilLine, Plus, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ListTools, useTableRows } from "../organization/list-tools";
import { ReportBasis } from "../reports/energy-chart";
import { useStationBatch } from "../reports/owner-report";
import { AnnualPlanDetails } from "./annual-plan-details";
import { Choice, EnergyColumn } from "./controls";
import { PlanEditor } from "./plan-editor";
import {
  type AnnualPlans,
  catalogLines,
  type PlanCatalog,
  type PlanKind,
  type PlanLine,
  planCells,
  planExport,
  planHeaders,
  planLines,
  planTable,
  planTypes,
} from "./plan-rows";
import { type PlanCheck, type PlanTrace, usePlanTrace } from "./plan-trace";
import { MeteringViewButton, RowMore } from "./view-button";
import { useYearQuery, YearExport } from "./year-tools";

async function readPlans(site: Station, role: Role, signal: AbortSignal, year: string) {
  try {
    if (!year) {
      const catalog = await jsonRequest<PlanCatalog | null>(
        role,
        stationPath(site.id, "metering/annual-plans"),
        signal,
      );
      return catalogLines(site, catalog);
    }
    const report = await jsonRequest<AnnualPlans | null>(
      role,
      stationPath(site.id, `metering/annual-plans/${year}`),
      signal,
    );
    if (!report?.planNotes) throw new ApiError("未取得年度备注，请刷新。", 409);
    return planLines(site, year, report);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
    if (!year) throw new ApiError("未取得历年计划，请输入四位年度后搜索。", 404);
    // 旧服务只有年表，仍可查看和编辑月计划，不提供年度备注写入。
    const report = await jsonRequest<AnnualPlans | null>(
      role,
      stationPath(site.id, `metering/annual?year=${year}`),
      signal,
    );
    return planLines(site, year, report);
  }
}

export function PlanEditButton({ label, onClick }: { label: string; onClick: () => void }) {
  // 移向“修改”浮签时的悬停保护只作用于本按钮，避免阻挡直移到另一行“查看”的首次移动。
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="sm" variant="ghost" aria-label={`修改 ${label}`} onClick={onClick}>
            修改
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          修改
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export function PlanList() {
  const scope = useYearQuery({ kind: "all" }, { optionalYear: true });
  return <List key={scope.key} scope={scope} />;
}
type Mode = { view: "detail" | "edit" | "withdraw"; line: PlanLine } | { view: "add" | "history" };

export function selectedPlan(selected: PlanLine[], visible: PlanLine[]) {
  return selected.length === 1 && visible.includes(selected[0]) ? selected[0] : undefined;
}

// 年表没有能力标志。每种来源只探明一次服务能力，办理依据须在用户选月后重新取。
function usePlanSupport(lines: PlanLine[], kind: PlanKind) {
  const line = lines.find((item) => item.kind === kind);
  const { trace } = usePlanTrace(line?.site.id ?? "", kind, line?.months[0].month);
  return trace?.supportsWithdrawalAndReentry === true;
}

export function matchesPlanYear(original: PlanLine[], current: PlanLine[], trace: PlanTrace) {
  const year = trace.period.slice(0, 4);
  const before = original.filter((row) => row.year === year && row.site.id === trace.stationId);
  return (
    before.length === 2 &&
    before.every((line) => {
      const after = current.find(
        (row) => row.site.id === trace.stationId && row.year === year && row.kind === line.kind,
      );
      return (
        after &&
        after.annualNote?.version === line.annualNote?.version &&
        after.annualNote?.note === line.annualNote?.note &&
        line.months.every((cell, i) => {
          const next = after.months[i];
          if (next.month !== cell.month) return false;
          if (cell.month !== trace.period || line.kind !== trace.source) {
            // 跨年目录不返回发电版次，指定年度的未填月则为 0。
            const noVersion = line.kind === "generation" && cell.version === null;
            return cell.kwh === next.kwh && (noVersion || cell.version === next.version);
          }
          return (
            next.kwh === trace.activeKwh &&
            (line.kind === "export"
              ? next.version === trace.activeVersion
              : next.version === null || next.version === (trace.activeVersion ?? 0))
          );
        })
      );
    })
  );
}

function List({ scope }: { scope: ReturnType<typeof useYearQuery<{ kind: string }>> }) {
  const { sites, label, filters, draft, setDraft, dirty, reload } = scope;
  const { role, hiddenPages } = useStation();
  const { rows: loaded, error } = useStationBatch(sites, readPlans, filters.year);
  const [verified, replace] = useState<PlanLine[][] | null>(null);
  const reports = verified ?? loaded;
  const { rows, incomplete } = planTable(reports ?? [], filters);
  const { visible, pager } = useTableRows(rows, {});
  const [dialog, open] = useState<Mode | null>(null);
  const [selected, select] = useState<PlanLine[]>([]);
  const close = () => open(null);
  const canEdit = (line: PlanLine) =>
    role === "operator" && (line.kind === "export" || !hiddenPages?.includes("energy"));
  const addable = incomplete.filter(canEdit);
  const single = selected.length === 1 && canEdit(selected[0]) ? selected[0] : undefined;
  const checked = visible.length > 0 && visible.every((row) => selected.includes(row));
  const yearTitle = filters.year ? `${filters.year} 年计划` : "全部年度";
  const summary = selected.length ? `已选 ${selected.length} 条` : yearTitle;
  const matches = (reports ?? [])
    .flat()
    .filter(
      (line) =>
        (filters.kind === "all" || line.kind === filters.kind) &&
        (line.kind === "export" || !hiddenPages?.includes("energy")),
    );
  const supports = { generation: usePlanSupport(matches, "generation"), export: usePlanSupport(matches, "export") };
  const history = filters.year ? matches.filter((line) => supports[line.kind]) : [];
  const choices = dialog?.view === "history" ? history : addable;
  const target = selectedPlan(selected, visible);
  const withdraw = target && canEdit(target) && supports[target.kind] ? target : undefined;
  const check: PlanCheck = async (trace, signal) => {
    const updated = await Promise.all(sites.map((site) => readPlans(site, role, signal, filters.year)));
    const index = sites.findIndex((site) => site.id === trace.stationId);
    const year = trace.period.slice(0, 4);
    const original = reports?.[index];
    const conflict = new ApiError("计划或备注与原条件不符，请刷新后核对原月历史，勿重复提交。", 409);
    if (!original) throw conflict;
    const current = updated[index];
    if (!filters.year && !current.some((line) => line.year === year)) {
      // 最后一项退出跨年目录后，仍按指定年查回原备注和两个种类。
      const retained = await readPlans(sites[index], role, signal, year);
      if (retained.some((line) => line.total !== null) || !matchesPlanYear(original, retained, trace)) throw conflict;
    } else if (!matchesPlanYear(original, current, trace)) throw conflict;
    return () => {
      replace(updated);
      select([]);
      close();
    };
  };
  return (
    <section className="panel min-w-0 overflow-hidden">
      <ListTools
        label="发电计划"
        {...scope.tools}
        summary={
          dirty ? (
            "条件已更改"
          ) : (
            <>
              {summary} <span className="text-muted-foreground text-sm font-normal">万 kWh</span>
            </>
          )
        }
        actions={
          !dirty &&
          reports && (
            <>
              {role === "operator" && (
                <>
                  <Button size="sm" disabled={!addable.length} onClick={() => open({ view: "add" })}>
                    <Plus />
                    新增
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!single}
                    onClick={() => single && open({ view: "edit", line: single })}
                  >
                    <PencilLine />
                    修改
                  </Button>
                  {(supports.generation || supports.export) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!withdraw}
                      onClick={() => withdraw && open({ view: "withdraw", line: withdraw })}
                    >
                      <Undo2 />
                      撤回误录
                    </Button>
                  )}
                </>
              )}
              {history.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => open({ view: "history" })}>
                  <History />
                  原月历史
                </Button>
              )}
              <YearExport
                name={`${filters.year || "全部年度"}-发电计划`}
                {...planExport(rows, label)}
                sites={sites}
                query={filters.year}
                reports={reports}
                read={readPlans}
                disabled={!rows.length}
              />
              <ReportBasis label="计划口径">
                <p>虚构计划按电站、年度和类型合计有效月份。未填为 —，零计划保留。</p>
                {role === "operator" && (
                  <p>新增限指定年度的空缺月份。修改限单选可编辑计划，撤回限本页单选且原月依据完整。</p>
                )}
                {role === "operator" && filters.year && !addable.length && <p>当前条件下没有可新增的月份。</p>}
                {(supports.generation || supports.export) && <p>原月历史按指定年度查询，包含已撤回月份。</p>}
              </ReportBasis>
            </>
          )
        }
      >
        <div data-energy-fields="plan">
          {scope.fields}
          <div data-energy-field="">
            <span>类型</span>
            <Choice
              label="类型"
              value={draft.kind}
              options={{ all: "全部类型", ...planTypes }}
              change={(kind) => setDraft({ ...draft, kind })}
            />
          </div>
        </div>
      </ListTools>
      {dirty && <Empty>待查询</Empty>}
      {!dirty && !reports && <Pending error={error} reload={reload} />}
      {!dirty && reports && (
        <>
          <div className="overflow-x-auto">
            <table className="data-table tabular-nums" data-ledger="plans" aria-label="发电计划（万 kWh）">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="全选本页"
                      checked={checked}
                      disabled={!visible.length}
                      ref={(node) => {
                        if (node) node.indeterminate = !checked && visible.some((row) => selected.includes(row));
                      }}
                      onChange={(event) =>
                        select([
                          ...selected.filter((row) => !visible.includes(row)),
                          ...(event.target.checked ? visible : []),
                        ])
                      }
                    />
                  </th>
                  {planHeaders.map((h, i) => (
                    <th key={h} scope="col" aria-label={h} className={i >= 3 ? "text-right" : undefined}>
                      {i > 3 ? h.split("（")[0] : <EnergyColumn title={h} />}
                    </th>
                  ))}
                  <th data-row-actions="">操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((line) => {
                  const title = `${label(line.site)} ${line.year} 年 ${planTypes[line.kind]}`;
                  return (
                    <tr
                      key={JSON.stringify([line.site.id, line.year, line.kind])}
                      data-state={selected.includes(line) ? "selected" : undefined}
                    >
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.includes(line)}
                          aria-label={`选择 ${title}`}
                          onChange={(e) =>
                            select(e.target.checked ? [...selected, line] : selected.filter((row) => row !== line))
                          }
                        />
                      </td>
                      {planCells(line, label(line.site)).map((value, i) => (
                        <td key={planHeaders[i]} className={i === 3 ? "font-semibold" : undefined}>
                          {value === "" ? "—" : value}
                        </td>
                      ))}
                      <td data-row-actions="">
                        <MeteringViewButton
                          label={title}
                          viewing={dialog?.view === "detail" && dialog.line === line}
                          onClick={() => open({ view: "detail", line })}
                        />
                        {canEdit(line) && (
                          <>
                            <PlanEditButton label={title} onClick={() => open({ view: "edit", line })} />
                            {supports[line.kind] && (
                              <RowMore label={title} action="撤回误录" open={() => open({ view: "withdraw", line })} />
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && <Empty>当前条件下暂无有效计划</Empty>}
          {rows.some((row) => !row.annualNote) && (
            <p className="text-muted-foreground px-4 py-2 text-sm">旧版未提供年度备注，导出列留空。</p>
          )}
          {pager}
        </>
      )}
      {dialog?.view === "detail" && (
        <AnnualPlanDetails
          line={dialog.line}
          label={label(dialog.line.site)}
          editable={canEdit(dialog.line)}
          close={close}
          reload={reload}
        />
      )}
      {dialog && dialog.view !== "detail" && (
        <PlanEditor
          mode={dialog.view}
          check={check}
          lines={"line" in dialog ? [dialog.line] : choices}
          label={label}
          close={close}
          reload={reload}
        />
      )}
    </section>
  );
}
