import { type MouseEventHandler, useCallback, useRef, useState } from "react";

import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ViewHint } from "../_components/view-hint";
import { Choice } from "../metering/controls";
import { RowMore } from "../metering/view-button";
import { useYearQuery, YearExport } from "../metering/year-tools";
import { ListTools, useTableRows } from "../organization/list-tools";
import { ReportBasis } from "../reports/energy-chart";
import { useStationBatch } from "../reports/owner-report";
import { AssessmentDialog } from "./assessment-dialog";
import { matchesReport, type Report } from "./assessments";
import { GroupDetail, type GroupView, groupView } from "./group-detail";
import {
  assessmentCells,
  assessmentGroups,
  assessmentHeaders,
  groupStatuses,
  itemStatuses,
  matchesGroup,
  sources,
} from "./group-rows";
import { AssessmentAmount } from "./original-fields";
import { TraceDialog } from "./trace-dialog";

const defaults = { start: "1", end: "12", status: "all", groupStatus: "all", source: "auto" };
const months = Array.from({ length: 12 }, (_, i) => String(i + 1));
function options(list: string[]) {
  return Object.fromEntries(list.map((n) => [n, `${n} 月`]));
}

async function readGroups(site: Station, role: Role, signal: AbortSignal, query: string, source: string) {
  const report = await jsonRequest<Report>(role, stationPath(site.id, `assessments?${query}`), signal);
  if (!matchesReport(report, site.id, new URLSearchParams(query), false))
    throw new Error("考核明细与所选电站或月份不符。");
  return {
    site,
    items: report.items,
    supportsSupplement: report.supportsSupplement,
    supportsOriginal: report.supportsOriginal,
    supportsOriginalItemName: report.supportsOriginalItemName,
    supportsGroupProgress: report.supportsGroupProgress,
    supportsGroupBasis: report.supportsGroupBasis,
    supportsVerifiedGroupProgress: report.supportsVerifiedGroupProgress,
    supportsRecordTrace: report.supportsRecordTrace,
    supportsWithdrawal: report.supportsWithdrawal,
    groupBases: report.groupBases,
    snapshot: report.snapshot,
    groups: assessmentGroups(site, report.records, source),
  };
}

type Scope = ReturnType<typeof useYearQuery<typeof defaults>>;
type SiteReport = Awaited<ReturnType<typeof readGroups>>;

function Register({
  reports,
  scope,
  close,
  onCloseAutoFocus,
}: {
  reports: SiteReport[];
  scope: Scope;
  close: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const { station, month } = useStation();
  const { label, filters } = scope;
  const range = months.slice(Number(filters.start) - 1, Number(filters.end));
  const [id, setId] = useState(reports.find((r) => r.site.id === station.id)?.site.id ?? reports[0].site.id);
  const [period, setPeriod] = useState(range.find((m) => Number(month.slice(5)) === Number(m)) ?? range[0]);
  const [next, setNext] = useState(false);
  const target = reports.find((r) => r.site.id === id);
  if (next && target)
    return (
      <AssessmentDialog
        selection={{
          items: target.items,
          supportsSupplement: target.supportsSupplement,
          supportsOriginal: target.supportsOriginal,
          supportsOriginalItemName: target.supportsOriginalItemName,
          supportsGroupProgress: target.supportsGroupProgress,
          supportsGroupBasis: target.supportsGroupBasis,
        }}
        target={{ id, name: label(target.site), month: `${filters.year}-${period.padStart(2, "0")}` }}
        close={close}
        refresh={scope.reload}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="wrap-anywhere sm:max-w-md">
        <DialogHeader>
          <DialogTitle>新增考核</DialogTitle>
          <DialogDescription>
            {filters.year} 年 {filters.start} 月{filters.start !== filters.end && `至 ${filters.end} 月`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 items-center gap-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-3 [&_button]:w-full">
          <Label htmlFor="registration-site">电站名称</Label>
          <Choice
            id="registration-site"
            label="登记电站"
            value={id}
            change={setId}
            options={Object.fromEntries(reports.map((r) => [r.site.id, label(r.site)]))}
          />
          <Label htmlFor="registration-month">考核月份</Label>
          <Choice id="registration-month" label="登记月份" value={period} change={setPeriod} options={options(range)} />
        </div>
        {!target?.items.length && <Empty>所选电站暂无可登记的考核项。</Empty>}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
          <Button disabled={!target?.items.length} onClick={() => setNext(true)}>
            下一步
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GroupViewButton({ label, onClick }: { label: string; onClick: MouseEventHandler<HTMLButtonElement> }) {
  return (
    <ViewHint>
      <Button size="sm" variant="ghost" aria-label={`查看 ${label}`} onClick={onClick}>
        查看
      </Button>
    </ViewHint>
  );
}

export function GroupEditButton({ label, onClick }: { label: string; onClick: MouseEventHandler<HTMLButtonElement> }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`修改 ${label}`} onClick={onClick}>
          修改
        </Button>
      </TooltipTrigger>
      <TooltipContent>修改</TooltipContent>
    </Tooltip>
  );
}

export function GroupList() {
  const scope = useYearQuery(defaults);
  return <List key={scope.key} scope={scope} />;
}

function List({ scope }: { scope: Scope }) {
  const { sites, label, filters, draft, setDraft, dirty, reload } = scope;
  const { role } = useStation();
  const query = new URLSearchParams({
    year: filters.year,
    startMonth: filters.start,
    endMonth: filters.end,
  }).toString();
  const read = useCallback(
    (site: Station, role: Role, signal: AbortSignal, query: string) =>
      readGroups(site, role, signal, query, filters.source),
    [filters.source],
  );
  const { rows: reports, error } = useStationBatch(sites, read, query);
  const groups = (reports?.flatMap((r) => r.groups) ?? [])
    .filter((g) => matchesGroup(g, filters))
    .sort((a, b) => b.month.localeCompare(a.month));
  const { visible, pager } = useTableRows(groups, {});
  const [dialog, open] = useState<GroupView | "add" | "lookup" | null>(null);
  const registerButton = useRef<HTMLButtonElement>(null);
  const traceSites =
    reports
      ?.filter((r) => r.supportsRecordTrace === true)
      .map((r) => ({
        id: r.site.id,
        name: label(r.site),
        allowItemName: r.supportsOriginalItemName === true,
      })) ?? [];
  const groupReport =
    dialog && typeof dialog === "object" ? reports?.find((r) => r.site.id === dialog.group.site.id) : undefined;
  const close = () => open(null);
  const canExport = reports?.every((r) => isSnapshot(r.snapshot));
  return (
    <section className="panel min-w-0 overflow-hidden">
      <ListTools
        label="两个细则"
        {...scope.tools}
        summary={dirty ? "条件已更改" : `${filters.year} 年 ${filters.start} 月至 ${filters.end} 月`}
        actions={
          !dirty &&
          reports && (
            <>
              {role === "operator" && (
                <Button ref={registerButton} size="sm" disabled={!reports.length} onClick={() => open("add")}>
                  <Plus />
                  新增
                </Button>
              )}
              {traceSites.length > 0 && (
                <Button variant="outline" size="sm" onClick={() => open("lookup")}>
                  原号查询
                </Button>
              )}
              <YearExport
                name={`两个细则-${filters.year}-${filters.start}至${filters.end}月`}
                headers={[...assessmentHeaders, "数值来源", "原单标识", "整组考核状态"]}
                rows={groups.map((g) => [
                  ...assessmentCells(g, label(g.site)),
                  g.original ? "原单" : "台账",
                  g.reference ?? null,
                  groupStatuses[g.groupStatus],
                ])}
                sites={sites}
                query={query}
                reports={reports}
                read={read}
                disabled={!canExport}
              />
              <ReportBasis label="汇总口径">
                <p>虚构台账不参与结算。原单优先时，未登记原单的按整数台账单独汇总。</p>
                <p>原单按电站、月份、单位和标识合并，无标识时逐笔列出。金额保留原精度，负数标红，缺值不补零。</p>
                <p>整组进度由运行员按原单登记，与逐笔状态分开。台账不适用整组进度。</p>
                {role === "operator" && <p>误录核对限有依据的独立人工初登，只能逐笔撤回。</p>}
              </ReportBasis>
            </>
          )
        }
      >
        <div data-energy-fields="assessments">
          {scope.fields}
          <div data-energy-field="">
            <span>月度</span>
            <div data-energy-range="">
              <Choice
                label="月度起始"
                value={draft.start}
                options={options(months.slice(0, Number(draft.end)))}
                change={(start) => setDraft({ ...draft, start })}
              />
              <span>至</span>
              <Choice
                label="月度结束"
                value={draft.end}
                options={options(months.slice(Number(draft.start) - 1))}
                change={(end) => setDraft({ ...draft, end })}
              />
            </div>
          </div>
          <div data-energy-field="">
            <span>数值来源</span>
            <Choice
              label="数值来源"
              value={draft.source}
              options={sources}
              change={(source) => setDraft({ ...draft, source })}
            />
          </div>
          <div data-energy-field="">
            <span>考核状态</span>
            <Choice
              label="整组考核状态"
              value={draft.groupStatus}
              options={{ all: "全部整组状态", ...groupStatuses }}
              change={(groupStatus) => setDraft({ ...draft, groupStatus })}
            />
          </div>
          <div data-energy-field="">
            <span>逐笔状态</span>
            <Choice
              label="逐笔状态"
              value={draft.status}
              options={{ all: "全部逐笔状态", ...itemStatuses }}
              change={(status) => setDraft({ ...draft, status })}
            />
          </div>
        </div>
      </ListTools>
      {dirty && <Empty>待查询</Empty>}
      {!dirty && !reports && <Pending error={error} reload={reload} />}
      {!dirty && reports && (
        <>
          <div className="overflow-x-auto">
            <table data-ledger="assessments" className="data-table tabular-nums" aria-label="按站月与考核单位汇总奖惩">
              <thead>
                <tr>
                  {assessmentHeaders.slice(0, 3).map((h) => (
                    <th key={h} rowSpan={2} scope="col">
                      {h}
                    </th>
                  ))}
                  <th className="text-center" colSpan={2} scope="colgroup">
                    奖励
                  </th>
                  <th className="text-center" colSpan={2} scope="colgroup">
                    惩罚
                  </th>
                  {assessmentHeaders.slice(7).map((h, i) => (
                    <th key={h} rowSpan={2} scope="col" className={i === 0 ? "text-right" : undefined}>
                      {h}
                    </th>
                  ))}
                  <th rowSpan={2} scope="col">
                    数值来源
                  </th>
                  <th rowSpan={2} scope="col">
                    考核状态（整组）
                  </th>
                  <th rowSpan={2} data-row-actions="">
                    操作
                  </th>
                </tr>
                <tr>
                  {assessmentHeaders.slice(3, 7).map((h) => (
                    <th key={h} scope="col" className="text-right">
                      {h.slice(2)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((group) => {
                  const title = `${label(group.site)} ${group.month} ${group.unit} ${group.reference ?? (group.original ? group.items.map((row) => row.id).join("、") : "整数台账")}`;
                  const report = reports.find((r) => r.site.id === group.site.id);
                  const canTrace = report?.supportsRecordTrace === true;
                  const disabledReason = canTrace ? undefined : "当前服务不支持原号查询，请用查看核对明细";
                  return (
                    <tr key={group.key}>
                      {assessmentCells(group, label(group.site)).map((cell, i) => (
                        <td key={assessmentHeaders[i]} className={i >= 3 && i <= 7 ? "text-right" : undefined}>
                          {i === 4 || i === 6 || i === 7 ? (
                            <AssessmentAmount amount={cell} conflicting={i === 7 && group.conflicting} />
                          ) : (
                            (cell ?? "未提供")
                          )}
                        </td>
                      ))}
                      <td>
                        {group.original ? "原单" : "台账"}
                        {group.reference && (
                          <div className="text-muted-foreground max-w-36 text-sm wrap-anywhere whitespace-normal">
                            {group.reference}
                          </div>
                        )}
                      </td>
                      <td>{groupStatuses[group.groupStatus]}</td>
                      <td data-row-actions="">
                        <GroupViewButton
                          label={title}
                          onClick={(event) => open(groupView(group, event.currentTarget))}
                        />
                        {role === "operator" && (
                          <>
                            <GroupEditButton
                              label={title}
                              onClick={(event) => open({ ...groupView(group, event.currentTarget), editing: true })}
                            />
                            <RowMore
                              label={title}
                              action="按笔核对误录"
                              disabledReason={disabledReason}
                              open={(trigger) => open({ ...groupView(group, trigger), tracing: true })}
                            />
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!groups.length && <Empty>当前范围暂无符合条件的考核记录。</Empty>}
          {!canExport && (
            <p role="status" className="text-muted-foreground px-4 py-2 text-sm">
              当前服务未提供可核对的版本，暂不能导出。
            </p>
          )}
          {pager}
        </>
      )}
      {dialog === "add" && reports && (
        <Register
          reports={reports}
          scope={scope}
          close={close}
          onCloseAutoFocus={(event) => restoreButtonFocus(registerButton.current, event)}
        />
      )}
      {dialog === "lookup" && traceSites.length > 0 && <TraceDialog sites={traceSites} close={close} />}
      {dialog && typeof dialog === "object" && (
        <GroupDetail {...dialog} report={groupReport} name={label(dialog.group.site)} close={close} reload={reload} />
      )}
    </section>
  );
}
