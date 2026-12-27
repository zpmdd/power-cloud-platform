import { useState } from "react";

import { Eye, PencilLine, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ListTools, useTableRows } from "../organization/list-tools";
import { useStationBatch } from "../reports/owner-report";
import { Choice } from "./controls";
import type { Annual } from "./metering";
import { PlanEditor } from "./plan-editor";
import { type PlanLine, planCells, planHeaders, planLines, planTypes } from "./plan-rows";
import { useYearQuery, YearExport } from "./year-tools";

async function readPlans(site: Station, role: Role, signal: AbortSignal, year: string) {
  const report = await jsonRequest<Annual & { stationId: string }>(
    role,
    stationPath(site.id, `metering/annual?year=${year}`),
    signal,
  );
  return planLines(site, year, report);
}

function PlanDetails({ line, label, close }: { line: PlanLine; label: string; close: () => void }) {
  const headers = [...planHeaders.slice(0, 3), ...planHeaders.slice(4), planHeaders[3], "备注"];
  const cells = planCells(line, label);
  const values = [...cells.slice(0, 3), ...cells.slice(4), cells[3], "未提供"];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>查看发电计划</DialogTitle>
          <DialogDescription>合计只含已建计划，未建月份显示为 —。</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-4 py-2 text-sm tabular-nums sm:grid-cols-2">
          {headers.map((name, index) => (
            <div key={name} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
              <dt className="text-muted-foreground text-right">{name}</dt>
              <dd className="wrap-anywhere">{values[index] || "—"}</dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlanList() {
  const scope = useYearQuery({ kind: "all" });
  return <List key={scope.key} scope={scope} />;
}
type Mode = { view: "detail" | "edit"; line: PlanLine } | { view: "add" };
function List({ scope }: { scope: ReturnType<typeof useYearQuery<{ kind: string }>> }) {
  const { sites, label, filters, draft, setDraft, dirty, reload } = scope;
  const { role, hiddenPages } = useStation();
  const { rows: reports, error } = useStationBatch(sites, readPlans, filters.year);
  const all = (reports?.flat() ?? []).filter((line) => filters.kind === "all" || filters.kind === line.kind);
  const rows = all.filter((line) => line.total !== null);
  const { visible, pager } = useTableRows(rows, {});
  const [dialog, open] = useState<Mode | null>(null);
  const [selected, select] = useState<PlanLine[]>([]);
  const close = () => open(null);
  const canEdit = (line: PlanLine) =>
    role === "operator" && (line.kind === "export" || !hiddenPages?.includes("energy"));
  const addable = all.filter((line) => canEdit(line) && line.months.some((m) => m.kwh === null));
  const single = selected.length === 1 && canEdit(selected[0]) ? selected[0] : undefined;
  const checked = visible.length > 0 && visible.every((row) => selected.includes(row));
  const table = rows.map((row) => planCells(row, label(row.site)));
  const summary = selected.length ? `已选 ${selected.length} 条` : "年度计划";
  const remove = "删除规则待确认，未开放删除";
  return (
    <section className="panel min-w-0 overflow-hidden">
      <ListTools
        label="发电计划"
        {...scope.tools}
        summary={dirty ? "条件已更改，请搜索" : summary}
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
                  <span title={remove}>
                    <Button size="sm" variant="outline" disabled aria-label={remove}>
                      <Trash2 />
                      删除
                    </Button>
                  </span>
                </>
              )}
              <YearExport
                name={`${filters.year}-发电计划`}
                rows={table}
                headers={planHeaders}
                sites={sites}
                query={filters.year}
                reports={reports}
                read={readPlans}
                disabled={!rows.length}
              />
            </>
          )
        }
      >
        {scope.fields} 类型
        <Choice
          label="类型"
          value={draft.kind}
          options={{ all: "全部类型", ...planTypes }}
          change={(kind) => setDraft({ ...draft, kind })}
        />
      </ListTools>
      {dirty && <Empty>请搜索或重置后查看计划。</Empty>}
      {!dirty && !reports && <Pending error={error} reload={reload} />}
      {!dirty && reports && (
        <>
          <div className="overflow-x-auto">
            <table
              className="data-table whitespace-nowrap tabular-nums [&_td]:text-right [&_th]:text-right"
              aria-label="发电计划"
            >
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
                  {planHeaders.map((h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ))}
                  <th className="bg-muted sticky right-0 border-l">操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((line) => {
                  const title = `${label(line.site)} ${line.year} 年 ${planTypes[line.kind]}`;
                  return (
                    <tr key={title} className={selected.includes(line) ? "bg-muted/50" : undefined}>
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
                        <td key={planHeaders[i]}>{value || "—"}</td>
                      ))}
                      <td className="bg-card sticky right-0 border-l">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          title="查看"
                          aria-label={`查看 ${title}`}
                          onClick={() => open({ view: "detail", line })}
                        >
                          <Eye />
                        </Button>
                        {canEdit(line) && (
                          <>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              title="修改"
                              aria-label={`修改 ${title}`}
                              onClick={() => open({ view: "edit", line })}
                            >
                              <PencilLine />
                            </Button>
                            <span title={remove}>
                              <Button size="icon-sm" variant="ghost" disabled aria-label={`${title} · ${remove}`}>
                                <Trash2 />
                              </Button>
                            </span>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && <Empty>所选年度与类型暂无计划。</Empty>}
          <p className="text-muted-foreground px-4 py-2 text-xs">
            合计只含已建月份，— 表示未建立。{role === "operator" && "新增和修改按月保存，删除规则待确认。"}
          </p>
          {pager}
        </>
      )}
      {dialog?.view === "detail" && <PlanDetails line={dialog.line} label={label(dialog.line.site)} close={close} />}
      {dialog && dialog.view !== "detail" && (
        <PlanEditor
          create={dialog.view === "add"}
          lines={dialog.view === "add" ? addable : [dialog.line]}
          label={label}
          close={close}
          reload={reload}
        />
      )}
    </section>
  );
}
