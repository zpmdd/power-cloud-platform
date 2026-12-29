import { type ComponentProps, Fragment, type ReactNode, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";
import { monthLabel, number, type Role, type Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Choice } from "../metering/controls";
import { amount, rate } from "../metering/metering";
import { type CheckedReport, ComparisonDownload, ComparisonReport } from "./comparison-report";
import { EnergyChart, ReportBasis } from "./energy-chart";
import { gridPeriod, initialFilters, useReportFilter } from "./grid-report";
import {
  comparisonCsv,
  comparisonRows,
  type OwnerRow,
  type OwnerSite,
  readProfile,
  readSiteMonth,
  type SiteReading,
  siteMonth,
} from "./owner-data";

const all = { owner: "*", station: "*" };

// 所选站点构成一次查询。切换条件时卸载旧查询，任何一站失败都不发布部分合计或下载。
export function useStationBatch<S extends Station, T>(
  sites: S[],
  read: (site: S, role: Role, signal: AbortSignal, period: string) => Promise<T>,
  period = "",
) {
  const { role } = useStation();
  const [result, setResult] = useState<{ rows?: T[]; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const requests = sites.map(async (site) => {
      try {
        return await read(site, role, signal, period);
      } catch (error) {
        throw new Error(`${site.name} · ${errorMessage(error)}`);
      }
    });
    void Promise.all(requests).then(
      (rows) => {
        if (!signal.aborted) setResult({ rows });
      },
      (error: Error) => {
        if (signal.aborted) return;
        controller.abort();
        setResult({ error: `${error.message} 未生成本次合计，请重试。` });
      },
    );
    return () => controller.abort();
  }, [sites, read, role, period]);
  return result;
}

function ReadingCell({ value, days, row }: { value: number | null; days: number | null; row: OwnerRow }) {
  return (
    <td>
      <div className="font-medium text-(--series-primary)">{amount(value, "kWh")}</div>
      <div className="text-muted-foreground text-xs font-normal">
        已报 {days ?? "—"} / {row.calendarDays} {row.kind === "电站" ? "天" : "站日"}
      </div>
    </td>
  );
}

function MetricCells({ metric, row }: { metric: OwnerRow["generation"]; row: OwnerRow }) {
  return (
    <>
      <td>{amount(metric.planKwh, "kWh")}</td>
      <ReadingCell value={metric.actualKwh} days={metric.dayCount} row={row} />
      <td>
        {rate(metric.completionRate)}
        {row.kind !== "电站" && (
          <div className="text-muted-foreground text-xs font-normal">
            可比 {metric.comparable} / {row.count} 站
          </div>
        )}
      </td>
    </>
  );
}

function OwnerTable({ sites, month, source }: { sites: SiteReading[]; month: string; source?: CheckedReport }) {
  const { rows, total, owners } = comparisonRows(sites);
  const unknownDays = [total.generation.dayCount, total.grid.dayCount, total.auxiliaryDays].includes(null);
  const empty =
    total.auxiliary === null &&
    [total.generation, total.grid].every((metric) => metric.planKwh === null && metric.actualKwh === null);
  const headers = [
    "业主 / 电站",
    "装机 (MW)",
    "发电计划",
    "实际发电量",
    "发电完成率",
    "上网计划",
    "上网电量",
    "上网完成率",
    "综合厂用电量",
  ];

  return (
    <section className="panel min-w-0 overflow-hidden" aria-label="业主及电站月度对照">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">{monthLabel(month)}</h2>
          <span className="text-muted-foreground text-(length:--work-label) tabular-nums">
            {owners} 家业主 · {total.count} 座电站 · kWh
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ReportBasis>
            <p>按档案业主分组，每站装机只计一次。发电、上网和厂用按各自已报站日合计，含实报零，缺项留空。</p>
            <p>发电和上网完成率分别按有正计划和实报的电站计算。已报合计除以对应计划合计，未报齐也计入。</p>
          </ReportBasis>
          <ComparisonDownload
            source={source}
            filename={`电力云平台-${month}-业主电量对照-虚构.csv`}
            csv={() => comparisonCsv(month, rows)}
          />
        </div>
      </div>
      {!empty && (
        <EnergyChart
          title="各业主已报电量"
          unit="kWh"
          kind="horizontal"
          series={["实际发电", "上网电量", "综合厂用"]}
          data={rows
            .filter((row) => row.kind === "业主小计")
            .map((row) => ({
              label: row.owner,
              values: [row.generation.actualKwh, row.grid.actualKwh, row.auxiliary],
            }))}
        />
      )}
      {empty && (
        <p role="status" className="bg-muted/40 text-muted-foreground px-4 py-3 text-sm">
          所选电站本月暂无发电和上网计划，也没有发电、上网或厂用电读数。
        </p>
      )}
      <div className="@container overflow-x-auto border-t">
        <table
          data-ledger="owners"
          className="data-table @max-4xl:[&_:is(td,th)]:px-2.5 [&_:is(td,th):not(:first-child)]:text-right"
        >
          <caption className="sr-only">{month} 同月业主与电站对照，装机容量单位 MW，电量单位 kWh</caption>
          <thead>
            <tr>
              {headers.map((header) => (
                <th scope="col" key={header} className="first:bg-muted @[22rem]:first:sticky @[22rem]:first:left-0">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={JSON.stringify([row.kind, row.owner, row.id])}
                className={row.kind === "电站" ? undefined : "bg-muted/35 border-t font-semibold"}
              >
                <td className="bg-card max-w-48 min-w-[148px] wrap-anywhere whitespace-normal @[22rem]:sticky @[22rem]:left-0">
                  {row.kind === "电站" ? (
                    <>
                      <div>{row.name}</div>
                      <div className="text-muted-foreground text-xs">{row.owner}</div>
                    </>
                  ) : (
                    <>
                      <div>
                        {row.owner}
                        {row.kind === "业主小计" ? "小计" : "合计"}
                      </div>
                      <div className="text-muted-foreground text-xs font-normal">{row.count} 座电站</div>
                    </>
                  )}
                </td>
                <td>{number(row.capacity)}</td>
                <MetricCells metric={row.generation} row={row} />
                <MetricCells metric={row.grid} row={row} />
                <ReadingCell value={row.auxiliary} days={row.auxiliaryDays} row={row} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {unknownDays && (
        <p className="text-muted-foreground border-t px-4 py-3 text-(length:--work-note)">
          部分已报天数未知，显示为“—”。{source && "CSV 对应项留空。"}
        </p>
      )}
    </section>
  );
}

function LegacyMonth({ sites, month, reload }: { sites: OwnerSite[]; month: string; reload: () => void }) {
  const { rows, error } = useStationBatch(sites, readSiteMonth, month);
  if (!rows) return <Pending error={error} reload={reload} />;
  return <OwnerTable sites={rows} month={month} />;
}

type Field = Omit<ComponentProps<typeof Choice>, "label">;
export type OwnerScope = { owner: Field; station: Field };
type ReportProps = {
  reload: () => void;
  conditions?: (scope: OwnerScope) => ReactNode;
  clearOnSwitch?: boolean;
  children?: (sites: OwnerSite[]) => ReactNode;
};

function ComparisonFilters({
  sites,
  filter,
  change,
  reload,
  conditions,
  clearOnSwitch,
  children,
}: ReportProps & {
  sites: Station[];
  filter: typeof all;
  change: (filter: typeof all) => void;
}) {
  const { month } = useStation();
  const { rows, error } = useStationBatch(sites, readProfile);
  const owned = useMemo(
    () => rows?.filter((site) => filter.owner === "*" || site.owner === filter.owner) ?? [],
    [rows, filter.owner],
  );
  const selected = useMemo(
    () => owned.filter((site) => filter.station === "*" || site.id === filter.station),
    [owned, filter.station],
  );
  const owner: Field = {
    value: filter.owner,
    options: { "*": "全部业主", ...Object.fromEntries((rows ?? []).map((site) => [site.owner, site.owner])) },
    change: (owner) => change({ ...all, owner }),
    disabled: !rows,
  };
  const station: Field = {
    value: filter.station,
    options: { "*": "全部电站", ...Object.fromEntries(owned.map((site) => [site.id, site.name])) },
    change: (station) => change({ ...filter, station }),
    disabled: !rows,
  };
  const fields = (
    <div data-report-fields="" className="panel flex flex-wrap items-center gap-3">
      {conditions ? (
        conditions({ owner, station })
      ) : (
        <div data-energy-fields="owner">
          <div data-energy-field="">
            <span>业主</span>
            <Choice label="按业主筛选" {...owner} />
          </div>
          <div data-energy-field="">
            <span>电站名称</span>
            <Choice label="按电站筛选" {...station} />
          </div>
        </div>
      )}
      {(filter.owner !== all.owner || filter.station !== all.station) && (
        <>
          <Button size="sm" variant="outline" onClick={() => change(all)}>
            清除筛选
          </Button>
          {clearOnSwitch && (
            <span className="text-muted-foreground text-(length:--work-label)">
              切换报表清除分站筛选，工作台电站不变
            </span>
          )}
        </>
      )}
    </div>
  );
  if (!rows)
    return (
      <>
        {conditions && fields}
        <Pending error={error} reload={reload} />
      </>
    );
  return (
    <>
      {fields}
      {selected.length ? (
        <Fragment key={JSON.stringify([month, filter])}>
          {children ? (
            children(selected)
          ) : (
            <ComparisonReport
              sites={selected}
              period={gridPeriod(month, false, initialFilters)}
              reload={reload}
              legacy={<LegacyMonth sites={selected} month={month} reload={reload} />}
            >
              {(source) => (
                <OwnerTable
                  sites={source.report.stations.map(({ grid }, index) => siteMonth(selected[index], grid.months[0]))}
                  month={month}
                  source={source}
                />
              )}
            </ComparisonReport>
          )}
        </Fragment>
      ) : (
        <Empty>当前授权范围内没有符合条件的电站。</Empty>
      )}
    </>
  );
}

export function OwnerReport({ revision, ...props }: ReportProps & { revision: number }) {
  const { station, stations, role, username, actorId, month } = useStation();
  const [filter, setFilter] = useReportFilter(all);
  const sites = useMemo(() => [...new Map(stations.map((site) => [site.id, site])).values()], [stations]);
  if (!sites.length) return <Empty>当前没有可对照的授权电站。</Empty>;
  return (
    <ComparisonFilters
      key={JSON.stringify([role, username, actorId, station.id, sites, month, revision])}
      sites={sites}
      filter={filter}
      change={setFilter}
      {...props}
    />
  );
}
