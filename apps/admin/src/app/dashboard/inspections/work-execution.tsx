import { useCallback, useMemo, useState } from "react";

import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { downloadName } from "@/lib/download-name";
import type { Role, Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { useStationBatch } from "../reports/owner-report";
import { ExecutionFields, ExecutionGrid, executionRange, MonthlyTable } from "./execution";
import {
  type Criteria,
  executionCsv,
  type OrganizationRow,
  organizationRows,
  readWorkReport,
  readWorkSite,
  taskTypes,
  type WorkReport,
  type WorkSite,
} from "./execution-data";
import { Choice, QueryGrid } from "./filters";

const all = { department: "*", project: "*", owner: "*", station: "*" };
type Scope = typeof all;
type Selection = { criteria: Criteria; scope: Scope };

function options(label: string, names: (string | null)[]): [string, string][] {
  const result: [string, string][] = [["*", `全部${label}`]];
  for (const name of new Set(names)) result.push([name ?? "unknown", name ?? "未登记"]);
  return result;
}

function inScope(sites: WorkSite[], scope: Scope) {
  return sites.filter(
    (site) =>
      (scope.department === "*" || scope.department === (site.productionDepartment ?? "unknown")) &&
      (scope.project === "*" || scope.project === site.project) &&
      (scope.owner === "*" || scope.owner === site.owner) &&
      (scope.station === "*" || scope.station === site.id),
  );
}

function ScopeFields({ sites, scope, change }: { sites: WorkSite[]; scope: Scope; change: (value: Scope) => void }) {
  const { station } = useStation();
  const departmentSites = inScope(sites, { ...all, department: scope.department });
  const projectSites = inScope(departmentSites, { ...all, project: scope.project });
  const available = inScope(projectSites, { ...all, owner: scope.owner });
  return (
    <div className="col-span-full grid min-w-0 grid-cols-subgrid items-end gap-x-3 gap-y-2">
      <Choice
        id="execution-department"
        label="生产部"
        value={scope.department}
        options={options(
          "生产部",
          sites.map((s) => s.productionDepartment),
        )}
        change={(department) => change({ ...all, department })}
      />
      <Choice
        id="execution-project"
        label="项目部"
        value={scope.project}
        options={options(
          "项目部",
          departmentSites.map((s) => s.project),
        )}
        change={(project) => change({ ...scope, project, owner: "*", station: "*" })}
      />
      {sites.length > 1 && (
        <>
          <Choice
            id="execution-owner"
            label="统计业主"
            value={scope.owner}
            options={options(
              "业主",
              projectSites.map((s) => s.owner),
            )}
            change={(owner) => change({ ...scope, owner, station: "*" })}
          />
          <Choice
            id="execution-station"
            label="统计电站"
            value={scope.station}
            options={[["*", "范围内全部电站"], ...available.map((s): [string, string] => [s.id, s.name])]}
            change={(station) => change({ ...scope, station })}
          />
          {scope.station !== station.id && (
            <Button
              type="button"
              size="sm"
              className="justify-self-end text-(--series-primary)"
              variant="ghost"
              onClick={() => change({ ...all, station: station.id })}
            >
              恢复工作台电站
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function ExportGrid({
  criteria,
  sites,
  reports,
  rows,
}: {
  criteria: Criteria;
  sites: WorkSite[];
  reports: WorkReport[];
  rows: OrganizationRow[];
}) {
  const { role } = useStation();
  const { busy, execute, failure } = useOperation({ readOnly: true });
  function download() {
    void execute(
      async (signal) => {
        await Promise.all(
          sites.map((site, index) => readWorkReport(site, role, signal, criteria, reports[index].snapshot)),
        );
        return executionCsv(rows, criteria.taskType === "all");
      },
      (csv) => {
        const link = document.createElement("a");
        link.download = downloadName(
          `任务执行情况统计-${sites.length === 1 ? sites[0].id : `${sites.length}站`}-${taskTypes[criteria.taskType]}-${criteria.year}年${criteria.startMonth}至${criteria.endMonth}月.csv`,
        );
        link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
        link.click();
      },
    );
  }
  return (
    <>
      <Button type="button" variant="outline" disabled={busy || failure?.conflict} onClick={download}>
        <Download /> {busy ? "核对中…" : "导出"}
      </Button>
      <Failure failure={failure} />
    </>
  );
}

function WorkResults({
  sites,
  selection,
  apply,
}: {
  sites: WorkSite[];
  selection: Selection;
  apply: (value: Selection) => void;
}) {
  const [draft, setDraft] = useState(selection);
  const { criteria, scope } = selection;
  const selected = useMemo(() => inScope(sites, scope), [sites, scope]);
  const read = useCallback(
    (site: WorkSite, role: Role, signal: AbortSignal) => readWorkReport(site, role, signal, criteria),
    [criteria],
  );
  const { rows: reports, error } = useStationBatch(selected, read);
  const rows = useMemo(() => reports && organizationRows(reports), [reports]);
  const excluded = reports?.reduce((sum, r) => sum + r.organization.excludedProductionCount, 0);
  const changed = JSON.stringify(draft) !== JSON.stringify(selection);
  const invalid = Number(draft.criteria.startMonth) > Number(draft.criteria.endMonth);
  return (
    <div className="min-w-0 space-y-3">
      <div className="panel space-y-2 p-3">
        <form
          aria-label="任务执行情况统计查询"
          onSubmit={(event) => {
            event.preventDefault();
            if (!invalid) apply(draft);
          }}
        >
          <QueryGrid layout="execution">
            <ExecutionFields draft={draft.criteria} setDraft={(criteria) => setDraft({ ...draft, criteria })} />
            <div className="flex min-w-0 flex-wrap items-center gap-2 @min-[820px]/query:justify-end">
              <Button type="submit" disabled={invalid}>
                统计
              </Button>
              {reports && rows?.length && !changed ? (
                <ExportGrid sites={selected} criteria={criteria} rows={rows} reports={reports} />
              ) : (
                <Button type="button" variant="outline" disabled>
                  <Download />
                  导出
                </Button>
              )}
            </div>
            <ScopeFields sites={sites} scope={draft.scope} change={(scope) => setDraft({ ...draft, scope })} />
          </QueryGrid>
        </form>
        {invalid && (
          <p role="alert" className="text-destructive text-(length:--work-body)">
            起始月不能晚于截止月。
          </p>
        )}
        {(changed || (scope.station === "*" && selected.length > 0)) && (
          <p className="text-muted-foreground wrap-anywhere text-(length:--work-label) tabular-nums" role="status">
            {changed && (
              <span className="text-(--series-primary)">条件已改，仍显示上次统计。 {executionRange(criteria)} · </span>
            )}
            {selected.length === 1 ? selected[0].name : `所选 ${selected.length} 座电站`}
          </p>
        )}
      </div>
      {!selected.length && <Empty>当前范围内没有可统计的授权电站。</Empty>}
      {selected.length > 0 && !reports && <Pending error={error} reload={() => apply(selection)} />}
      {reports && rows && selected.length > 0 && (
        <>
          {excluded ? (
            <p className="text-muted-foreground text-sm" role="status">
              组织统计排除 {excluded} 项生产任务（派发项目部缺失或与站档不符）。
            </p>
          ) : null}
          <ExecutionGrid rows={rows} showType={criteria.taskType === "all"} />
          <details className="space-y-3">
            <summary className="cursor-pointer text-sm text-(--series-primary)">
              各站月度明细 · 执行率与退回统计
            </summary>
            {reports.map((r, i) => (
              <div key={r.stationId} className="space-y-3">
                <h3 className="font-medium wrap-anywhere text-(length:--work-body)">
                  {selected[i].name} · {r.organization.project}
                </h3>
                {r.groups.map((group) => (
                  <MonthlyTable group={group} key={group.taskType} />
                ))}
              </div>
            ))}
          </details>
        </>
      )}
    </div>
  );
}

function WorkScope({ sites, initial, retry }: { sites: Station[]; initial: string; retry: () => void }) {
  const { month } = useStation();
  const { rows, error } = useStationBatch(sites, readWorkSite);
  const [selection, setSelection] = useState<Selection>({
    criteria: { taskType: "production", year: month.slice(0, 4), startMonth: "1", endMonth: "12" },
    scope: { ...all, station: initial },
  });
  const [revision, setRevision] = useState(0);
  if (!rows) return <Pending error={error} reload={retry} />;
  return (
    <WorkResults
      key={revision}
      sites={rows}
      selection={selection}
      apply={(next) => {
        setSelection(next);
        setRevision((n) => n + 1);
      }}
    />
  );
}

export function WorkExecution() {
  const { role, actorId, station, stations } = useStation();
  const [revision, retry] = useState(0);
  const sites = useMemo(() => [...new Map(stations.map((site) => [site.id, site])).values()], [stations]);
  if (!sites.some((s) => s.id === station.id)) return <Empty>当前没有可统计的授权电站。</Empty>;
  return (
    <WorkScope
      key={JSON.stringify([role, actorId, station.id, sites, revision])}
      sites={sites}
      initial={station.id}
      retry={() => retry((n) => n + 1)}
    />
  );
}
