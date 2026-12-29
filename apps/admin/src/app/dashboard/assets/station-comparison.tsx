import { type ComponentProps, useCallback, useEffect, useState } from "react";

import { ArrowLeft, Download } from "lucide-react";
import { toast } from "sonner";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api";
import { number, type Station } from "@/lib/power";
import { regionLabels } from "@/lib/station-options";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { StatisticsChart } from "../_components/statistics-chart";
import { ReportBasis } from "../reports/energy-chart";
import { AssetFilters, Choice } from "./asset-filters";
import type { Filters } from "./assets";
import {
  comparisonCSV,
  comparisonStats,
  comparisonTable,
  comparisonTypes,
  distinctStations,
  type ManualReading,
  type ModuleRegistration,
  moduleColumns,
  type StationStats,
  verifyStations,
} from "./comparison";
import { FilterField, filterGrid } from "./filter-field";

type Load<T> = (signal: AbortSignal) => Promise<T>;

function useComparisonData<T>(read: Load<T>, revision: number) {
  const [result, setResult] = useState<{ read: Load<T>; revision: number; data?: T; error?: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void read(signal).then(
      (data) => {
        if (!signal.aborted) setResult({ read, revision, data });
      },
      (error) => {
        if (!signal.aborted) setResult({ read, revision, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [read, revision]);
  return result?.read === read && result.revision === revision ? result : undefined;
}

function ComparisonFailure({ message, retry }: { message: string; retry: () => void }) {
  const { reload } = useStation();
  return (
    <div className="space-y-3 p-4 text-center">
      <Pending error={message} reload={retry} />
      <p className="text-muted-foreground text-(length:--work-body)">数据未核齐，已暂停合计和导出。</p>
      <Button size="sm" variant="outline" onClick={reload}>
        刷新授权站点
      </Button>
    </div>
  );
}

function downloadTable(csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "电力云平台-多站设备统计（虚构样例）.csv";
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  link.click();
}

export function ModuleCounts({
  connected,
  registration,
  manual,
}: {
  connected: string;
  registration?: ModuleRegistration;
  manual?: ManualReading;
}) {
  const data = manual?.data;
  return (
    <>
      {registration && (
        <td className="text-right whitespace-nowrap tabular-nums">
          <div className="font-medium text-(--series-primary)">
            {registration.blocks === null ? "—" : number(registration.blocks)}
          </div>
          <div className="text-muted-foreground text-(length:--work-note)">{registration.label}</div>
        </td>
      )}
      <td className="text-right whitespace-nowrap text-(--series-primary) tabular-nums">
        {manual && connected ? `接入 ${connected} 行` : connected}
      </td>
      {manual && (
        <td className="space-y-0.5 text-right whitespace-nowrap tabular-nums">
          <div>手工登记数量 {data?.quantity == null ? "—" : number(data.quantity)}</div>
          <div className="text-muted-foreground text-(length:--work-note)">
            {manual.label}
            {data && data.records > 0 && ` · 已填 ${number(data.recorded)} / ${number(data.records)} 行`}
          </div>
        </td>
      )}
    </>
  );
}

function RowCells({
  cells,
  headers,
  typeCount,
  registration,
  manual,
}: {
  cells: (string | number)[];
  headers: string[];
  typeCount: number;
  registration?: ModuleRegistration;
  manual?: ManualReading;
}) {
  const stationColumn = typeCount ? 1 : 0;
  return (
    <>
      {typeCount > 0 && <td className="w-14">{cells[0]}</td>}
      <th scope="row" className="bg-card sticky left-0 z-10 max-w-48 min-w-32 wrap-anywhere whitespace-normal">
        {cells[stationColumn]}
      </th>
      {cells.slice(stationColumn + 1).map((cell, index) => {
        const header = headers[index + stationColumn + 1];
        const deviceCount = index >= 1 && index <= typeCount;
        const capacity = typeCount > 0 && index === 0;
        let text = typeof cell === "number" ? number(cell) : cell;
        if (capacity && cell === "") text = "—";
        if (header === "组件") {
          return <ModuleCounts key="组件" connected={text} registration={registration} manual={manual} />;
        }
        const alignment =
          typeof cell === "number" || capacity ? "text-right" : "min-w-28 max-w-52 wrap-anywhere whitespace-normal";
        return (
          <td key={header} className={deviceCount ? "text-right text-(--series-primary)" : alignment}>
            {text}
          </td>
        );
      })}
    </>
  );
}

export function StationStatusChart({ rows }: { rows: StationStats[] }) {
  const sites = rows.map((row) => ({ id: row.stationId, name: row.stationName }));
  const label = regionLabels(sites);
  return (
    <div className="min-w-0 border-t [&>figure]:rounded-none [&>figure]:border-0">
      <StatisticsChart
        title="各站设备状态"
        kind="horizontal"
        unit="台"
        series={["正常", "告警"]}
        data={rows.map(({ byStatus }, index) => ({
          label: label(sites[index]),
          values: [byStatus.normal, byStatus.warning],
        }))}
      />
    </div>
  );
}

function Report({
  rows,
  types,
  filters,
  sites,
  block,
}: {
  rows: StationStats[];
  types: string[];
  filters: Filters;
  sites: Station[];
  block: (message: string) => void;
}) {
  const { role } = useStation();
  const { busy, execute } = useOperation();
  const table = comparisonTable(rows, types, useBusinessView() === "asset-statistics");
  const { registrations, manual, headers } = moduleColumns(table, filters);

  function exportCurrent() {
    void execute(
      (signal) => verifyStations(role, sites, signal).catch(errorMessage),
      (message) => {
        if (message) {
          block(message);
          return;
        }
        try {
          downloadTable(comparisonCSV(table, filters));
          toast.success("已请求下载当前对照表");
        } catch {
          toast.error("未能下载对照表，请重试。");
        }
      },
    );
  }

  return (
    <>
      <StationStatusChart rows={rows} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
        <h2 className="panel-title">设备统计 · {rows.length} 站</h2>
        <div className="flex flex-wrap items-center gap-2">
          <ReportBasis>
            <p>全站装机按站计一次，不随设备筛选折算。</p>
            {table.typeCount > 0 && (
              <p>
                {registrations ? "组件块数仅合计各站档案已登记值。" : "组件仅计匹配的接入行。"}
                {manual && "手工数量须各站填齐才合计。"}
                不同来源分列，不相加。空白或 — 表示未提供，0 表示已报零值。
              </p>
            )}
          </ReportBasis>
          <Button size="sm" variant="outline" disabled={busy} onClick={exportCurrent}>
            <Download />
            {busy ? "正在核对授权…" : "导出 CSV"}
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="data-table">
          <caption className="sr-only">授权站点设备数量与全站装机对照</caption>
          <thead>
            <tr>
              {headers.map((header, index) => {
                const station = index === (table.typeCount ? 1 : 0);
                const alignment = ["序号", "业主", "能源类型", "站点编号"].includes(header)
                  ? "text-left"
                  : "text-right";
                return (
                  <th key={header} scope="col" className={station ? "bg-muted sticky left-0 z-10" : alignment}>
                    {header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {table.body.map((cells, index) => (
              <tr key={rows[index].stationId}>
                <RowCells
                  cells={cells}
                  headers={table.headers}
                  typeCount={table.typeCount}
                  registration={registrations?.body[index]}
                  manual={manual?.body[index]}
                />
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted/50 border-t font-semibold">
            <tr>
              <RowCells
                cells={table.footer}
                headers={table.headers}
                typeCount={table.typeCount}
                registration={registrations?.footer}
                manual={manual?.footer}
              />
            </tr>
          </tfoot>
        </table>
      </div>
      {!manual?.body.some((item) => item.data?.records) && rows.every((row) => row.total === 0) && (
        <Empty>所选站点没有符合条件的设备，仍计入各站全站装机。</Empty>
      )}
    </>
  );
}

function choices(items: string[]): [string, string][] {
  return Array.from(new Set(items), (item) => [item, item]);
}

export function StatisticsChoice({ label, value, options, change }: ComponentProps<typeof Choice>) {
  const prompt = label === "电站名称" ? "请选择" : `请选择${label}`;
  const selected = options.find(([id]) => id === value)?.[1] ?? value;
  return (
    <Select value={`v${value}`} onValueChange={(next) => change(next.slice(1))}>
      <FilterField label={label}>
        <SelectTrigger
          aria-label={label}
          title={selected || `全部${label}`}
          className="min-w-0 *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue>
            <span className={value ? "truncate" : "text-muted-foreground truncate"}>{selected || prompt}</span>
          </SelectValue>
        </SelectTrigger>
      </FilterField>
      <SelectContent position="popper" collisionPadding={8}>
        <SelectItem value="v">全部{label}</SelectItem>
        {options.map(([id, name]) => (
          <SelectItem key={id} value={`v${id}`} className="[overflow-wrap:anywhere] whitespace-normal">
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function StationComparison({ initial, back }: { initial: Filters; back: () => void }) {
  const { role, stations } = useStation();
  const report = useBusinessView() === "asset-statistics";
  const Filter = report ? StatisticsChoice : Choice;
  const [sites] = useState(() => distinctStations(stations));
  const [filters, setFilters] = useState({ ...initial, modelClassId: "" });
  const [stationId, setStationId] = useState("");
  const [owner, setOwner] = useState("");
  const [energy, setEnergy] = useState("");
  const [revision, setRevision] = useState(0);
  const [blocked, setBlocked] = useState("");
  function retry() {
    setBlocked("");
    setRevision((value) => value + 1);
  }
  const types = useComparisonData(
    useCallback((signal) => comparisonTypes(role, sites, signal), [role, sites]),
    revision,
  );
  const stats = useComparisonData(
    useCallback((signal) => comparisonStats(role, sites, filters, signal, report), [role, sites, filters, report]),
    revision,
  );
  const all = !blocked && types?.data ? stats?.data : undefined;
  const rows = all?.filter(
    (item) =>
      (!stationId || item.stationId === stationId) &&
      (!owner || item.owner === owner) &&
      (!energy || item.energyType === energy),
  );
  const columns =
    types?.data && all
      ? Array.from(
          new Set([...types.data.map((group) => group.type), ...all.flatMap((row) => Object.keys(row.byType))]),
        )
      : undefined;
  const error = blocked || (types?.error ?? stats?.error);
  const siteFilter = all && (
    <Filter
      label={report ? "电站名称" : "电站"}
      value={stationId}
      change={setStationId}
      options={all.map((site) => [site.stationId, `${site.stationName} · ${site.stationId}`])}
    />
  );
  const energyFilter = all && (
    <Filter label="能源类型" value={energy} change={setEnergy} options={choices(all.map((site) => site.energyType))} />
  );

  function clearStations() {
    setStationId("");
    setOwner("");
    setEnergy("");
  }

  return (
    <div className="min-w-0 space-y-4">
      <PageHeading
        title={report ? "设备台账统计" : "多站设备统计"}
        detail={`已授权 ${sites.length} 站 · 虚构样例`}
        reload={retry}
      >
        <Button variant="outline" onClick={back}>
          <ArrowLeft />
          {report ? "本站台账统计" : "返回设备运维中心"}
        </Button>
      </PageHeading>
      {!sites.length && <Empty>当前没有授权站点</Empty>}
      {sites.length > 0 && (
        <section className="panel @container" aria-label="多站对照">
          <div className="@container border-b p-4">
            <div className={filterGrid}>
              {all && (
                <>
                  {report ? energyFilter : siteFilter}
                  <Filter
                    label="业主"
                    value={owner}
                    change={setOwner}
                    options={choices(all.map((site) => site.owner))}
                  />
                  {report ? siteFilter : energyFilter}
                  <div className="flex flex-wrap gap-2 [&_button]:h-[36px]">
                    {report && (
                      <Button type="button" size="sm" onClick={retry}>
                        统计
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!stationId && !owner && !energy}
                      onClick={clearStations}
                    >
                      清除站点筛选
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
          {!blocked && types?.data && (
            <AssetFilters filters={filters} change={setFilters} types={types.data} classes={[]} />
          )}
          {error && <ComparisonFailure message={error} retry={retry} />}
          {!error && (!rows || !columns) && <Pending reload={retry} />}
          {rows && columns && !rows.length && (
            <Empty>
              没有符合条件的授权站点
              <Button variant="outline" size="sm" onClick={clearStations}>
                清除站点筛选
              </Button>
            </Empty>
          )}
          {rows && columns && rows.length > 0 && (
            <Report
              key={JSON.stringify([stationId, owner, energy])}
              rows={rows}
              types={columns}
              filters={filters}
              sites={sites}
              block={setBlocked}
            />
          )}
        </section>
      )}
    </div>
  );
}
