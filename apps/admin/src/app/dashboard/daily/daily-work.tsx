"use client";

import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import { PencilLine, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import { stationOptions } from "@/lib/station-options";

import { MonthSelect, PageHeading } from "../_components/controls";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { EnergyReport } from "../energy/_components/energy-report";
import { Choice, EnergyColumn } from "../metering/controls";
import { DailyDetail } from "../metering/daily-detail";
import { detailText, limitedLabel } from "../metering/daily-details";
import { DailyHistoryButton } from "../metering/daily-history";
import {
  DailyExport,
  type DailyResult,
  type Filters,
  limitOptions,
  matches,
  queryFor,
  rangeError,
  useDailyTimes,
} from "../metering/daily-range";
import { DailyBasis, TimeCells, TimeHeaders } from "../metering/daily-times";
import type { DailyListCheck } from "../metering/daily-trace";
import { amount, availableDays, type Reading, type Target, type Unit } from "../metering/metering";
import { ReadingDialog } from "../metering/reading-dialog";
import { MeteringViewButton } from "../metering/view-button";
import { ListTools, useTableRows } from "../organization/list-tools";
import { DailyWithdrawal } from "./daily-withdrawal";

type Edit = Target & { availableDates?: string[] };

const emptyFilters: Filters = { startDate: "", endDate: "", limit: "all" };

// 空白只表示未手选日期。查询、核对、导出与填报始终共用明确的站内区间。
export function dailyListRange(month: string, input: Filters) {
  const [year, monthNumber] = month.split("-").map(Number);
  const end = Date.UTC(year, monthNumber, 0);
  const endDate = new Date(end).toISOString().slice(0, 10);
  const monthDates = { startDate: `${month}-01`, endDate };
  const automatic = !input.startDate && !input.endDate;
  const start = Math.max(Date.UTC(1000, 0, 1), end - 365 * 86400000);
  const filters = automatic ? { ...input, startDate: new Date(start).toISOString().slice(0, 10), endDate } : input;
  return { automatic, filters, monthDates };
}

export function DailyWork() {
  const entry = useBusinessView();
  const { hiddenPages, month, mayLeave } = useStation();
  const [view, setView] = useState("merged");
  if (entry !== "daily" || hiddenPages?.includes("metering")) return <EnergyReport daily />;
  return (
    <Tabs
      value={view}
      onValueChange={(value) => {
        if (mayLeave()) setView(value);
      }}
      className="min-w-0 gap-4"
    >
      <TabsList aria-label="日报类型">
        <TabsTrigger value="merged">合并日报</TabsTrigger>
        <TabsTrigger value="generation">发电日报</TabsTrigger>
      </TabsList>
      <TabsContent value="merged" className="min-w-0">
        <ProductionList key={month} />
      </TabsContent>
      <TabsContent value="generation" className="min-w-0">
        <EnergyReport daily />
      </TabsContent>
    </Tabs>
  );
}

function AddReport({
  filters,
  days,
  automatic,
  open,
  trigger,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  filters: Filters;
  days: Reading[];
  automatic: boolean;
  open: (target: Edit) => void;
}) {
  const { station, role } = useStation();
  const { busy, execute, failure } = useOperation({ readOnly: true });
  const [choices, setChoices] = useState<string[]>([]);
  const dateSelect = useRef<HTMLSelectElement>(null);
  const cancelled = useRef<boolean>(false);
  useLayoutEffect(() => {
    if (choices.length) restoreButtonFocus(dateSelect.current);
    else if (cancelled.current) {
      // 选日后由填报窗接焦，仅在取消选日时返回新增。
      cancelled.current = false;
      restoreButtonFocus(trigger.current);
    }
  }, [choices.length, trigger]);

  function start(period: string, availableDates: string[]) {
    setChoices([]);
    open({ kind: "daily", period, availableDates, version: null, values: {}, history: false });
  }
  function add() {
    void execute(
      async (signal) => {
        // 限电筛选可能隐藏同日的独立日报，选填日期须核对未筛选的区间。
        if (filters.limit === "all") return days;
        const all: Filters = { ...filters, limit: "all" };
        const result = await jsonRequest<DailyResult>(
          role,
          stationPath(station.id, `metering/daily?${queryFor(all)}`),
          signal,
        );
        if (!matches(result, station.id, all)) throw new ApiError("无法核对填报日期，请重新查询。", 409);
        return result.days;
      },
      (rows) => {
        const availableDates = availableDays(filters, rows);
        if (!availableDates.length) {
          toast.info("本区间的独立日报已全部填报，请选择其他日期区间或修订已有记录。");
          return;
        }
        if (automatic) setChoices(availableDates.reverse());
        else start(availableDates[0], availableDates);
      },
    );
  }
  if (choices.length > 0) {
    return (
      <>
        <select
          ref={dateSelect}
          aria-label="新增日报的填报日期"
          className="bg-background h-9 rounded-md border px-2 text-sm"
          value=""
          onChange={(event) => start(event.target.value, choices)}
        >
          <option value="" disabled>
            请选择填报日期
          </option>
          {choices.map((date) => (
            <option key={date} value={date}>
              {date}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            cancelled.current = true;
            setChoices([]);
          }}
        >
          取消新增
        </Button>
      </>
    );
  }
  return (
    <>
      <Button ref={trigger} size="sm" onClick={add} disabled={busy}>
        <Plus />
        {busy ? "核对日期中…" : "新增"}
      </Button>
      <Failure failure={failure} />
    </>
  );
}

function limitedColor(value: boolean | null) {
  if (value === null) return "text-muted-foreground";
  return value ? "bg-primary/10 text-(--series-primary)" : "bg-muted text-foreground";
}

export function DailyStationCell({ name }: { name: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <td>{name}</td>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="wrap-anywhere whitespace-pre-wrap">
        {name}
      </TooltipContent>
    </Tooltip>
  );
}

export function focusSavedDay(period: string, edits: Iterable<HTMLButtonElement>, add: HTMLButtonElement | null) {
  const target = Array.from(edits).find((button) => button.dataset.dailyEdit === period) ?? add;
  if (!target || target.ownerDocument.activeElement !== target.ownerDocument.body) return;
  restoreButtonFocus(target);
  if (target.ownerDocument.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function ProductionList() {
  const { role, station, stations, month, update } = useStation();
  const options = stationOptions(stations);
  const stationName = options.label(station);
  const writable = role === "operator";
  const [stationChosen, setStationChosen] = useState(false);
  const [input, setInput] = useState(emptyFilters);
  const { automatic, filters, monthDates } = dailyListRange(month, input);
  const [unit, setUnit] = useState<Unit>("万 kWh");
  const [selected, setSelected] = useState<Reading[]>([]);
  const [lastDay, setLastDay] = useState<string | undefined>(undefined);
  const [dialog, setDialog] = useState<Reading | Edit>();
  const addButton = useRef<HTMLButtonElement>(null);
  const rows = useRef<HTMLTableSectionElement>(null);
  const savedDay = useRef<{ stationId: string; query: string; period: string } | null>(null);
  const detail = dialog && "date" in dialog ? dialog : undefined;
  const edit = dialog && "kind" in dialog ? dialog : undefined;
  const error = rangeError(filters);
  const query = error ? "" : queryFor(filters);
  const result = useResource<DailyResult | null>(
    role,
    query ? stationPath(station.id, `metering/daily?${query}`) : null,
  );
  const mismatch = result.data !== undefined && !matches(result.data, station.id, filters);
  const data = mismatch ? undefined : result.data;
  const timing = useDailyTimes(query, data?.snapshot);
  const days = data?.days.slice().reverse() ?? [];
  const { visible, pager, first } = useTableRows(days, {});
  // 普通保存后原入口会随列表卸载。只在同一查询返回时找回本页同日入口。
  useLayoutEffect(() => {
    const saved = savedDay.current;
    if (!saved) return;
    const sameList = writable && saved.stationId === station.id && saved.query === query;
    if (sameList && !data && !result.error && !mismatch) return;
    savedDay.current = null;
    if (sameList && data) {
      const edits = rows.current?.querySelectorAll<HTMLButtonElement>("button[data-daily-edit]") ?? [];
      focusSavedDay(saved.period, edits, addButton.current);
    }
  }, [data, mismatch, query, result.error, station.id, writable]);
  const selectedRow = selected.length === 1 ? selected[0] : undefined;
  const single = selectedRow && visible.includes(selectedRow) ? selectedRow : undefined;
  const summary = selected.length
    ? `已选 ${selected.length} 条${selectedRow ? ` · ${selectedRow.date}` : ""}`
    : "合并日报";
  const list: DailyListCheck = {
    limit: filters.limit,
    async read(signal) {
      const next = await jsonRequest<DailyResult>(role, stationPath(station.id, `metering/daily?${query}`), signal);
      if (!matches(next, station.id, filters) || !isSnapshot(next.snapshot))
        throw new ApiError("未能核对当前筛选列表，请刷新并按原日查留痕，勿重复提交。", 409);
      return next;
    },
    apply(next, period) {
      setDialog(undefined);
      setSelected([]);
      setLastDay(period);
      result.replace(next);
    },
  };
  const pageChecked = visible.every((row) => selected.includes(row));
  function change(patch: Partial<Filters>) {
    setInput({ ...input, ...patch });
    setLastDay(undefined);
    setSelected([]);
    first();
  }
  function reload() {
    setDialog(undefined);
    setSelected([]);
    result.reload();
  }
  function modify(row: Reading) {
    setDialog({ kind: "daily", period: row.date, version: row.version, values: row, history: false });
  }
  return (
    <div className="min-w-0 space-y-4">
      <PageHeading title="生产日报" detail={!writable && "只读"}>
        <MonthSelect />
        <Choice
          label="电量单位"
          value={unit}
          options={{ "万 kWh": "万 kWh", kWh: "kWh" }}
          change={(value) => setUnit(value as Unit)}
        />
      </PageHeading>
      <section className="panel overflow-hidden">
        <ListTools
          label="生产日报"
          summary={
            error ? (
              <span id="daily-list-error" role="alert" className="text-destructive text-sm">
                {error}
              </span>
            ) : (
              summary
            )
          }
          filtering={stationChosen || !automatic || input.limit !== "all"}
          onSearch={() => {
            first();
            reload();
          }}
          reset={() => {
            setStationChosen(false);
            change(emptyFilters);
            reload();
          }}
          refresh={reload}
          actions={
            data && (
              <>
                {writable && (
                  <>
                    <AddReport
                      trigger={addButton}
                      key={`${stationChosen}:${automatic}:${query}:${data.snapshot}`}
                      automatic={automatic}
                      filters={filters}
                      days={days}
                      open={(target) => setDialog((current) => current ?? target)}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!selectedRow}
                      onClick={() => selectedRow && modify(selectedRow)}
                    >
                      <PencilLine />
                      {selectedRow?.version === null ? "补录" : "修改"}
                    </Button>
                    <DailyWithdrawal key={single?.date} row={single} list={list} unit={unit} refresh={reload} />
                  </>
                )}
                <DailyHistoryButton
                  startDate={filters.startDate}
                  endDate={filters.endDate}
                  initial={single?.date ?? lastDay}
                  unit={unit}
                />
                <DailyExport
                  key={query + unit}
                  filters={filters}
                  unit={unit}
                  snapshot={data.snapshot}
                  timing={timing}
                  empty={!days.length}
                  refresh={reload}
                />
                <DailyBasis>
                  <p>默认查到所选月末，含首尾最多 366 天。区间导出包含筛选结果的所有页。</p>
                  {writable && <p>修改限单选。撤回限本页单选且人工履历完整的整份独立日报。</p>}
                </DailyBasis>
              </>
            )
          }
        >
          <div data-energy-fields="daily">
            <div data-energy-field="">
              <Label htmlFor="daily-station">电站名称</Label>
              <select
                id="daily-station"
                className="bg-background h-9 max-w-full rounded-md border px-2 text-sm"
                value={stationChosen ? station.id : ""}
                onChange={(event) => {
                  const stationId = event.target.value;
                  if (stationId && !options.selectable(stationId)) return;
                  if (stationId && stationId !== station.id) {
                    update({ stationId });
                    return;
                  }
                  setStationChosen(!!stationId);
                  setSelected([]);
                  first();
                }}
              >
                <option value="">请选择</option>
                {options.sites.map((site) => (
                  <option key={site.id} value={site.id} disabled={!options.selectable(site.id)}>
                    {options.label(site)}
                  </option>
                ))}
              </select>
            </div>
            <div data-energy-field="">
              <Label htmlFor="daily-start">起始日期</Label>
              <Input
                type="date"
                id="daily-start"
                aria-label="填报开始日期"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "daily-list-error" : undefined}
                className="w-auto max-w-full"
                value={input.startDate}
                onChange={(event) => change({ startDate: event.target.value })}
              />
            </div>
            <div data-energy-field="">
              <Label htmlFor="daily-end">结束日期</Label>
              <Input
                type="date"
                id="daily-end"
                aria-label="填报结束日期"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "daily-list-error" : undefined}
                className="w-auto max-w-full"
                value={input.endDate}
                onChange={(event) => change({ endDate: event.target.value })}
              />
            </div>
            <div data-energy-field="">
              <span>是否限电</span>
              <Choice
                label="是否限电"
                options={{ ...limitOptions, true: "是", false: "否" }}
                value={filters.limit}
                change={(value) => change({ limit: value as Filters["limit"] })}
              />
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => change(monthDates)}>
            仅看所选月
          </Button>
        </ListTools>
        {!error && (
          <p
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 pb-3 text-sm wrap-anywhere tabular-nums"
            aria-live="polite"
          >
            <span>
              {stationChosen ? "" : "当前站 "}
              {stationName}
            </span>
            <span>
              {automatic && "默认区间 "}
              {filters.startDate} 至 {filters.endDate}
            </span>
            <span>{limitOptions[filters.limit]}</span>
          </p>
        )}
        {!error && !data && (
          <Pending reload={reload} error={mismatch ? "返回的电站、日期或限电状态与查询不符。" : result.error} />
        )}
        {data && (
          <>
            {days.length ? (
              <div className="overflow-x-auto border-t">
                <table className="data-table" data-ledger="daily" aria-label="生产日报区间列表">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="全选本页日报"
                          checked={pageChecked}
                          onChange={(event) => {
                            const other = selected.filter((day) => !visible.includes(day));
                            setSelected(event.target.checked ? [...other, ...visible] : other);
                          }}
                        />
                      </th>
                      <th>电站名称</th>
                      <th>填报日期（所属日）</th>
                      <TimeHeaders />
                      <th>总辐射量计量方式</th>
                      <th className="text-right">
                        <EnergyColumn title={`日发电量（${unit}）`} />
                      </th>
                      <th className="text-right">
                        <EnergyColumn title={`日上网电量（${unit}）`} />
                      </th>
                      <th className="text-right">
                        <EnergyColumn title={`日下网电量（${unit}）`} />
                      </th>
                      <th className="text-right">
                        <EnergyColumn title={`综合厂用电量（${unit}）`} />
                      </th>
                      <th>是否限电</th>
                      <th data-row-actions="">操作</th>
                    </tr>
                  </thead>
                  <tbody ref={rows}>
                    {visible.map((row) => (
                      <tr key={row.date} data-state={selected.includes(row) ? "selected" : undefined}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`选择 ${row.date} 日报`}
                            checked={selected.includes(row)}
                            onChange={(event) =>
                              setSelected(
                                event.target.checked ? [...selected, row] : selected.filter((day) => row !== day),
                              )
                            }
                          />
                        </td>
                        <DailyStationCell name={stationName} />
                        <td>{row.date}</td>
                        <TimeCells times={timing.times?.[row.date]} />
                        <td className="max-w-48 [overflow-wrap:anywhere] whitespace-normal">
                          {detailText(row.details, "irradiationMethod", unit)}
                        </td>
                        <td className="text-right">{amount(row.generationKwh, unit)}</td>
                        <td className="text-right">{amount(row.exportKwh, unit)}</td>
                        <td className="text-right">{amount(row.importKwh, unit)}</td>
                        <td className="text-right">{amount(row.auxiliaryKwh, unit)}</td>
                        <td>
                          <span className={`rounded px-2 py-0.5 text-xs ${limitedColor(row.limited)}`}>
                            {limitedLabel(row.limited)}
                          </span>
                        </td>
                        <td data-row-actions="">
                          <MeteringViewButton
                            label={`${row.date} 生产日报`}
                            viewing={detail === row}
                            onClick={() => setDialog(row)}
                          />
                          {writable && (
                            <Button
                              data-daily-edit={row.date}
                              aria-label={`${row.version === null ? "补录" : "修订"} ${row.date} 独立日报`}
                              size="sm"
                              variant="ghost"
                              onClick={() => modify(row)}
                            >
                              {row.version === null ? "补录" : "修订"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>当前电站、日期及限电条件下暂无日报。</Empty>
            )}
            {pager}
          </>
        )}
      </section>
      {detail && <DailyDetail row={detail} close={() => setDialog(undefined)} refresh={reload} unit={unit} />}
      {writable && edit && (
        <ReadingDialog
          target={edit}
          list={list}
          availableDates={edit.availableDates}
          onDailySaved={(period) => {
            savedDay.current = { stationId: station.id, query, period };
          }}
          onCloseAutoFocus={edit.availableDates ? (event) => restoreButtonFocus(addButton.current, event) : undefined}
          unit={unit}
          close={() => setDialog(undefined)}
          refresh={reload}
        />
      )}
    </div>
  );
}
