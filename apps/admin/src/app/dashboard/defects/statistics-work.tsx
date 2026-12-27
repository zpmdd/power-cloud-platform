import { type ReactNode, useMemo, useState } from "react";

import { ChartColumn, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role, Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { reportSites } from "../_components/report-selection";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import { useStationBatch } from "../reports/owner-report";
import { daysInMonth } from "../reports/report";
import { belongsToSite, type SiteProfile } from "../stations/profile";
import { type Category, categoryLabel, queryFor, type Stats } from "./defects";
import { Choice } from "./fields";
import { DateFields, rangeError, StatisticsExport } from "./query-controls";
import { useDefectReport } from "./use-defect-report";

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
      <section className="panel flex flex-wrap items-center gap-3 p-4 text-sm" aria-label="缺陷统计条件">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          业主
          <div className="w-44 max-w-full">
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
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          电站名称
          <div className="w-52 max-w-full">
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
        <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
          <legend className="sr-only">报缺日期（东八区）</legend>
          时间段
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
        <p className="text-muted-foreground w-full text-xs">
          选择授权电站后按报缺日期（东八区）统计，工作台电站不变。导出包含本次查询的全部分组和工单明细，不含待确认指标。
          {data?.snapshot === null && "当前服务未提供统计快照，暂不可导出。"}
        </p>
      </section>
      <StatisticsTables
        site={selected}
        stats={data?.stats}
        categories={data?.categories}
        pending={query && !data ? <Pending error={report.error} reload={report.reload} /> : null}
      />
    </div>
  );
}

const measures = ["期内新增缺陷", "期内逾期完成", "期内合格", "期内未完成", "消缺合格率（%）", "消缺完成率（%）"];

export function StatisticsTables({
  site,
  stats,
  categories,
  pending,
}: {
  site?: ReportSite;
  stats?: Stats;
  categories?: Category[];
  pending?: ReactNode;
}) {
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
          <span role="status" className="pb-2 text-sm">
            匹配报缺工单 {stats.total} 条
          </span>
        )}
      </div>
      {pending ?? (
        <>
          <TabsContent value="summary" className="min-w-0">
            <div className="overflow-x-auto">
              <table aria-label="缺陷统计" className="data-table text-center [&_th]:text-center">
                <thead>
                  <tr>
                    <th>电站名称</th>
                    <th>核定容量（MW）</th>
                    {measures.map((name) => (
                      <th key={name}>{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {site && stats?.total ? (
                    <tr>
                      <td className="min-w-36 wrap-anywhere whitespace-normal">{site.name}</td>
                      <td>{site.approvedMW ?? "—"}</td>
                      {measures.map((name) => (
                        <td key={name} title="统计口径待确认">
                          —
                        </td>
                      ))}
                    </tr>
                  ) : (
                    <tr>
                      <td colSpan={8} className="text-muted-foreground py-8 text-center">
                        暂无数据
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-muted-foreground p-4 text-xs">
              核定容量取自电站档案。期内新增、逾期完成、合格、未完成及两项比率的统计口径待确认，横线表示暂无可用数值。
            </p>
          </TabsContent>
          <TabsContent value="type" className="min-w-0">
            <GroupTable title="设备类型" counts={stats?.byDeviceType} />
          </TabsContent>
          <TabsContent value="category" className="min-w-0">
            <GroupTable title="缺陷类别" counts={stats?.byCategory} names={names} />
          </TabsContent>
        </>
      )}
    </Tabs>
  );
}

function GroupTable({
  title,
  counts,
  names,
}: {
  title: string;
  counts?: Record<string, number>;
  names?: Map<string, string>;
}) {
  const { visible, pager } = useTableRows(Object.entries(counts ?? {}), {});
  function groupName(id: string) {
    if (!id.trim()) return "未记录";
    return names ? (names.get(id) ?? `未匹配类别（${id}）`) : id;
  }
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label={`按${title}统计`}>
          <thead>
            <tr>
              <th>{title}</th>
              <th className="text-right">报缺工单数（条）</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(([id, count]) => (
              <tr key={id}>
                <td className="wrap-anywhere whitespace-pre-wrap">{groupName(id)}</td>
                <td className="text-right tabular-nums">{count}</td>
              </tr>
            ))}
            {!visible.length && (
              <tr>
                <td colSpan={2} className="text-muted-foreground py-8 text-center">
                  暂无数据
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
