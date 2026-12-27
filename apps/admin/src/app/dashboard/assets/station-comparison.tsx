import { type ComponentProps, useCallback, useEffect, useState } from "react";

import { ArrowLeft, Download, Search } from "lucide-react";
import { toast } from "sonner";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/api";
import { number, type Station } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { AssetFilters, Choice } from "./asset-filters";
import type { Filters, ManualModules } from "./assets";
import {
  comparisonCSV,
  comparisonStats,
  comparisonTable,
  comparisonTypes,
  distinctStations,
  type ModuleRegistration,
  moduleColumns,
  type StationStats,
  verifyStations,
} from "./comparison";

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
      <p className="text-muted-foreground text-xs">数据未核对完整，已暂停合计和导出。授权范围变化时请刷新站点列表。</p>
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
  manual?: ManualModules | null;
}) {
  return (
    <>
      {registration && (
        <td className="text-right whitespace-nowrap tabular-nums">
          <div className="font-medium text-blue-700 dark:text-blue-300">
            {registration.blocks === null ? "—" : number(registration.blocks)}
          </div>
          <div className="text-muted-foreground text-xs">{registration.label}</div>
        </td>
      )}
      <td className="text-right whitespace-nowrap text-blue-700 tabular-nums dark:text-blue-300">
        {manual === undefined ? connected : `接入 ${connected || "—"} 行`}
      </td>
      {manual !== undefined && (
        <td className="space-y-0.5 text-right whitespace-nowrap tabular-nums">
          <div>手工登记数量 {manual?.quantity == null ? "—" : number(manual.quantity)}</div>
          <div className="text-muted-foreground text-xs">
            {!manual && "手工数据未核齐"}
            {manual?.records === 0 && "无手工记录"}
            {manual && manual.records > 0 && `已填 ${number(manual.recorded)} / ${number(manual.records)} 行`}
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
  manual?: ManualModules | null;
}) {
  return (
    <>
      <th
        scope="row"
        className={`bg-card sticky left-0 z-10 max-w-48 [overflow-wrap:anywhere] whitespace-normal ${typeCount ? "w-14" : "min-w-32"}`}
      >
        {cells[0]}
      </th>
      {cells.slice(1).map((cell, index) => {
        const deviceCount = index >= 2 && index < 2 + typeCount;
        const capacity = typeCount > 0 && index === 1;
        let text = typeof cell === "number" ? number(cell) : cell;
        if (capacity && !cell) text = "—";
        if (headers[index + 1] === "组件") {
          return <ModuleCounts key="组件" connected={text} registration={registration} manual={manual} />;
        }
        const alignment = typeof cell === "number" || capacity ? "text-right" : "";
        return (
          <td
            key={headers[index + 1]}
            className={deviceCount ? "text-right text-blue-700 dark:text-blue-300" : alignment}
          >
            {text}
          </td>
        );
      })}
    </>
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
        <h2 className="panel-title">设备统计 · {rows.length} 站</h2>
        <Button size="sm" variant="outline" disabled={busy} onClick={exportCurrent}>
          <Download />
          {busy ? "正在核对授权…" : "导出 CSV"}
        </Button>
      </div>
      {table.typeCount > 0 && (
        <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed">
          {registrations
            ? "组件块数取自整站档案，每站只计一次。仅合计已登记值，未填报或未返回不计为零。"
            : "已限定设备范围，组件仅列符合条件的接入行数，不列整站档案块数和手工登记数量。"}
          {manual && "各站均有在册手工组件记录且数量填齐时，才合计手工登记数量。"}
          各来源与设备台数、部件数分别统计，不相加。
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="data-table">
          <caption className="sr-only">授权站点设备数量与全站装机对照</caption>
          <thead>
            <tr>
              {headers.map((header, index) => (
                <th
                  key={header}
                  scope="col"
                  className={index >= 3 ? "text-right" : "first:bg-muted first:sticky first:left-0 first:z-10"}
                >
                  {header}
                </th>
              ))}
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
      {!manual && rows.every((row) => row.total === 0) && (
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
      <div className="flex max-w-full min-w-0 items-center gap-2 text-sm">
        <span className="shrink-0">{label}</span>
        <SelectTrigger
          aria-label={label}
          title={selected || `全部${label}`}
          className="min-w-0 *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue>
            <span className={value ? "truncate" : "text-muted-foreground truncate"}>{selected || prompt}</span>
          </SelectValue>
        </SelectTrigger>
      </div>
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
  const Filter = report ? StatisticsChoice : Choice;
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
    <div className="space-y-5">
      <PageHeading
        title={report ? "设备台账统计" : "多站设备统计"}
        detail={`工作台已授权 ${sites.length} 站 · 仅统计虚构设备资料`}
        reload={retry}
      >
        <Button variant="outline" onClick={back}>
          <ArrowLeft />
          {report ? "本站台账统计" : "返回设备运维中心"}
        </Button>
      </PageHeading>
      {!sites.length && <Empty>当前没有授权站点</Empty>}
      {sites.length > 0 && (
        <section className="panel @container overflow-hidden" aria-label="多站对照">
          <div className="space-y-2 border-b p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="panel-title mr-2">统计范围</h2>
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
                  {report && (
                    <Button type="button" size="sm" onClick={retry}>
                      <Search />
                      统计
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={!stationId && !owner && !energy} onClick={clearStations}>
                    清除站点筛选
                  </Button>
                </>
              )}
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {report && "未选择的条件不限范围。"}
              表格和 CSV
              仅包含同时符合电站、业主和能源类型筛选的站点。全站装机按站点计一次，设备筛选只影响数量。站内区域和模型分类仅用于单站视图。
              {report && "未返回的类型留空，明确填报的零值显示为 0。核定容量未维护时显示破折号，并保留合计空值。"}
            </p>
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
