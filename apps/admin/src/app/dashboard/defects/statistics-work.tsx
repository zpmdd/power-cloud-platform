import { type ReactNode, useMemo, useState } from "react";

import { ChartColumn, Download, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { reportSites } from "../_components/report-selection";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import { useStationBatch } from "../reports/owner-report";
import { daysInMonth } from "../reports/report";
import { belongsToSite, type SiteProfile } from "../stations/profile";
import { type Category, categoryLabel, type Defect, queryFor, type Stats } from "./defects";
import { Choice } from "./fields";
import { DateFields, rangeError, StatisticsExport } from "./query-controls";
import { ReportedChart } from "./statistics";
import {
  type Dates,
  type PeriodCounts,
  periodCells,
  periodCounts,
  periodCsv,
  periodHeaders,
  periodRule,
} from "./statistics-period";
import { recordCategories, useDefectReport } from "./use-defect-report";

type ReportSite = Station & { owner: string; approvedMW: number | null };

async function readSite(site: Station, role: Role, signal: AbortSignal): Promise<ReportSite> {
  const profile = await jsonRequest<SiteProfile & { approvedMW?: number | null }>(
    role,
    stationPath(site.id, "sites"),
    signal,
  );
  if (!belongsToSite(site, profile) || typeof profile.owner !== "string" || !profile.owner.trim()) {
    throw new ApiError("站点档案与当前授权电站不一致或缺少业主。", 0);
  }
  const mw = profile.approvedMW;
  return { ...site, owner: profile.owner, approvedMW: mw != null && Number.isFinite(mw) && mw >= 0 ? mw : null };
}

export function StatisticsWork() {
  const { stations, role, actorId } = useStation();
  const [revision, retry] = useState(0);
  const sites = useMemo(() => {
    const options = stationOptions(stations);
    return options.sites.filter((site) => options.selectable(site.id));
  }, [stations]);
  if (!sites.length) return <Empty>当前没有可统计的授权电站。</Empty>;
  return (
    <StationStatistics
      key={JSON.stringify([role, actorId, sites, revision])}
      sites={sites}
      retry={() => retry((n) => n + 1)}
    />
  );
}

function StationStatistics({ sites, retry }: { sites: Station[]; retry: () => void }) {
  const { role, month } = useStation();
  const { rows, error } = useStationBatch(sites, readSite);
  const [owner, setOwner] = useState("");
  const [stationId, choose] = useState("");
  const [period, setPeriod] = useState({ startDate: `${month}-01`, endDate: `${month}-${daysInMonth(month)}` });
  const [submitted, submit] = useState(false);
  const available = reportSites(rows ?? [], owner || null);
  const selected = rows?.find((site) => site.id === stationId && (!owner || owner === site.owner));
  const dateError = rangeError("报缺", period.startDate, period.endDate);
  const query = submitted && selected && !dateError ? queryFor(period) : null;
  const report = useDefectReport(role, stationId, query);
  const data = report.data;
  const counts = periodCounts(data?.items ?? [], period);
  const path =
    query && data?.snapshot
      ? `${stationPath(stationId, "defects/stats/export")}${query}&snapshot=${data.snapshot}`
      : null;
  if (!rows) return <Pending error={error} reload={retry} />;
  const owners = [...new Set(rows.map((row) => row.owner))];
  const { label } = stationOptions(sites);
  function changeOwner(next: string) {
    setOwner(next);
    choose("");
    submit(false);
  }
  return (
    <div className="min-w-0 space-y-4">
      <section
        className="panel @container space-y-3 p-4 text-(length:--work-body)"
        data-order-filters=""
        aria-label="缺陷统计条件"
      >
        <div className="grid min-w-0 items-start gap-3 @[580px]:grid-cols-2 @[1120px]:grid-cols-[1fr_1fr_1.65fr]">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-muted-foreground w-[4.25em] shrink-0 text-right font-medium">业主</span>
            <div className="min-w-0 flex-1">
              <Choice
                label="业主"
                required
                options={owners.map((name) => ({ id: name, name }))}
                value={owner}
                onChange={changeOwner}
              />
            </div>
            {owner && (
              <Button variant="ghost" size="icon-sm" aria-label="清除业主筛选" onClick={() => changeOwner("")}>
                <X />
              </Button>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-muted-foreground w-[4.25em] shrink-0 text-right font-medium">电站名称</span>
            <div className="min-w-0 flex-1">
              <Choice
                label="电站名称"
                required
                options={available.map((site) => ({ id: site.id, name: label(site) }))}
                value={stationId}
                onChange={(id) => {
                  choose(id);
                  submit(false);
                }}
              />
            </div>
          </div>
          <fieldset className="grid min-w-0 grid-cols-[4.25em_minmax(0,1fr)] items-center gap-x-2 gap-y-1 @[580px]:col-span-2 @[1120px]:col-span-1 [&_input]:h-9 [&_input]:w-full [&>div]:grid @[580px]:[&>div]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @max-[580px]:[&>div>span]:text-center [&>span:last-child]:col-start-2">
            <legend className="sr-only">报缺日期（东八区）</legend>
            <span className="text-muted-foreground w-[4.25em] shrink-0 text-right font-medium">报缺日期</span>
            <DateFields
              kind="报缺"
              start={period.startDate}
              end={period.endDate}
              error={dateError}
              change={(startDate, endDate) => {
                setPeriod({ startDate, endDate });
                submit(false);
              }}
            />
          </fieldset>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            disabled={!selected || !!dateError || (!!query && !data && !report.error)}
            onClick={() => (submitted ? report.reload() : submit(true))}
          >
            <ChartColumn />
            统计
          </Button>
          <StatisticsExport
            key={path}
            path={path}
            stationId={stationId}
            empty={data?.stats.total === 0}
            reload={report.reload}
          />
          {counts.added > 0 && counts.completed !== null && selected && data?.snapshot ? (
            <PeriodDownload
              key={`period-${path}`}
              site={selected}
              period={period}
              snapshot={data.snapshot}
              counts={counts}
              reload={retry}
            />
          ) : null}
          <span className="text-muted-foreground ml-auto text-(length:--work-note)">东八区 · 工作台电站不变</span>
        </div>
        {data?.snapshot === null && <p role="status">当前服务未提供统计快照，暂不可导出。</p>}
      </section>
      <StatisticsTables
        site={selected}
        stats={data?.stats}
        records={data?.items}
        counts={counts}
        categories={data && recordCategories(data)}
        pending={query && !data ? <Pending error={report.error} reload={report.reload} /> : null}
      />
    </div>
  );
}

function PeriodDownload({
  site,
  period,
  snapshot,
  counts,
  reload,
}: {
  site: ReportSite;
  period: Dates;
  snapshot: string;
  counts: PeriodCounts;
  reload: () => void;
}) {
  const { role } = useStation();
  const { busy, failure, execute } = useOperation();
  function save() {
    void execute(
      async (signal) => {
        const [current, profile] = await Promise.all([
          jsonRequest<{ stationId: string; snapshot: string }>(
            role,
            stationPath(site.id, "defects/stats/report") + queryFor(period),
            signal,
          ),
          readSite(site, role, signal),
        ]);
        if (
          current.stationId !== site.id ||
          current.snapshot !== snapshot ||
          profile.owner !== site.owner ||
          profile.approvedMW !== site.approvedMW
        ) {
          throw new ApiError("统计结果或电站档案已变化，请重新加载并统计。", 409);
        }
        return periodCsv(site, period, counts);
      },
      (href) => {
        const link = document.createElement("a");
        link.href = href;
        link.download = `电力云平台-缺陷统计-${site.id}-${period.startDate || "不限起日"}至${period.endDate}-虚构演示.csv`;
        link.click();
      },
    );
  }
  return (
    <>
      <Button variant="outline" disabled={busy || failure?.conflict} onClick={save}>
        <Download />
        {busy ? "核对中…" : "导出演示横表"}
      </Button>
      <Failure failure={failure} onRefresh={reload} />
    </>
  );
}

export function StatisticsTables({
  site,
  stats,
  records,
  counts,
  categories,
  pending,
}: {
  site?: ReportSite;
  stats?: Stats;
  records?: Pick<Defect, "reportedAt">[];
  counts: PeriodCounts;
  categories?: Category[];
  pending?: ReactNode;
}) {
  const values = periodCells(counts);
  const prompt = site ? "待统计" : "请选择电站";
  const names = new Map(categories?.map((item) => [item.id, categoryLabel(item)]));
  return (
    <Tabs defaultValue="summary" className="panel min-w-0 gap-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 pt-2">
        <TabsList variant="line" aria-label="缺陷统计分项" className="h-auto max-w-full flex-wrap">
          <TabsTrigger value="summary">缺陷统计</TabsTrigger>
          <TabsTrigger value="type">按设备类型</TabsTrigger>
          <TabsTrigger value="category">按缺陷类别</TabsTrigger>
        </TabsList>
        {stats && (
          <span role="status" className="pb-2 text-(length:--work-body) tabular-nums">
            匹配报缺工单 {stats.total} 条
          </span>
        )}
      </div>
      {pending ?? (
        <>
          <TabsContent value="summary" className="min-w-0">
            <div className="overflow-x-auto">
              <table
                aria-label="缺陷统计"
                className="data-table min-w-[760px] text-right [&_td:first-child:not([colspan])]:text-left [&_th]:text-right [&_th]:text-balance [&_th]:whitespace-normal [&_th:first-child]:text-left"
              >
                <thead>
                  <tr>
                    <th>电站名称</th>
                    <th>核定容量（MW）</th>
                    {periodHeaders.map((name) => (
                      <th key={name}>{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {site && stats?.total ? (
                    <tr>
                      <td className="min-w-36 wrap-anywhere whitespace-normal">{site.name}</td>
                      <td>{site.approvedMW ?? "—"}</td>
                      {periodHeaders.map((name, index) => (
                        <td key={name} className="tabular-nums">
                          {values[index] ?? "—"}
                        </td>
                      ))}
                    </tr>
                  ) : (
                    <tr>
                      <td colSpan={8} className="text-muted-foreground py-8 text-center">
                        {stats ? "当前范围无报缺工单" : prompt}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-4 gap-y-2 border-t px-4 py-3 leading-relaxed text-(length:--work-body)">
              {counts.added > 0 && (
                <p className="text-foreground font-medium tabular-nums">
                  {counts.completed === null
                    ? "请补充结束日期后核算完成情况。"
                    : `期内完成 ${counts.completed} 条 / 新增 ${counts.added} 条`}
                  {counts.unconfirmed > 0 && `（归档时间待核 ${counts.unconfirmed} 条，暂计未完成）`}
                </p>
              )}
              <details className="ml-auto space-y-2 open:basis-full">
                <summary className="w-fit cursor-pointer font-medium text-(--series-primary)">
                  统计口径与数据来源
                </summary>
                {counts.completed !== null && counts.completed > 0 && (
                  <p className="text-foreground tabular-nums">
                    逾期结果已登记 {counts.historical?.lateRecorded ?? 0} / {counts.completed} 条 · 合格结果已登记{" "}
                    {counts.historical?.qualificationRecorded ?? 0} / {counts.completed} 条
                    {counts.historical?.qualificationRecorded
                      ? ` · 演示合格率分母 ${counts.historical.qualificationRecorded} 条`
                      : null}
                  </p>
                )}
                <p>{periodRule}</p>
                <p>
                  逾期与合格以期内完成单的虚构原始记录为准，合格率仅按已登记合格结果的工单计算。正式判据待确认，无审批效力。
                </p>
                <p>核定容量取自电站档案。无依据的指标在表内显示“—”，导出留空。</p>
              </details>
            </div>
            {site && stats && records && <ReportedChart records={records} />}
          </TabsContent>
          <TabsContent value="type" className="min-w-0">
            <GroupTable title="设备类型" counts={stats?.byDeviceType} total={stats?.total} />
          </TabsContent>
          <TabsContent value="category" className="min-w-0">
            <GroupTable title="缺陷类别" counts={stats?.byCategory} names={names} total={stats?.total} />
          </TabsContent>
        </>
      )}
    </Tabs>
  );
}

function GroupTable({
  title,
  counts,
  total,
  names,
}: {
  title: string;
  counts?: Record<string, number>;
  total?: number;
  names?: Map<string, string>;
}) {
  const { visible, pager } = useTableRows(Object.entries(counts ?? {}), {});
  function groupName(id: string) {
    if (!id.trim()) return "未记录";
    if (names) return names.get(id) ?? `未匹配类别（${id}）`;
    return id === "未记录" || id !== id.trim() ? `「${id}」` : id;
  }
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label={`按${title}统计`}>
          <thead>
            <tr>
              <th>{title}</th>
              <th className="w-1/2 text-right whitespace-normal">报缺工单数（条）</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(([id, count]) => (
              <tr key={id}>
                <td className="wrap-anywhere whitespace-pre-wrap">{groupName(id)}</td>
                <td className="text-right tabular-nums">
                  <div className="flex items-center justify-end gap-3">
                    {total && count != null ? (
                      <span aria-hidden className="bg-muted h-2 flex-1 rounded-full">
                        <span
                          className="block h-full origin-left rounded-full bg-(--series-primary) motion-safe:transition-transform motion-safe:duration-300 motion-safe:starting:scale-x-0"
                          style={{ width: `${(count / total) * 100}%` }}
                        />
                      </span>
                    ) : null}
                    <span className="min-w-[4ch]">{count ?? "—"}</span>
                  </div>
                </td>
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={2} className="text-muted-foreground py-8 text-center">
                  {counts ? "无匹配分组" : "待统计"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {visible.length > 0 && pager}
    </>
  );
}
