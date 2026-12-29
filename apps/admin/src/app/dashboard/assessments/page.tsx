"use client";

import { useState } from "react";

import { ArrowDownRight, ArrowUpRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot, stationPath } from "@/lib/api";
import { monthLabel, number, timestamp } from "@/lib/power";

import { FileButton, MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import styles from "../energy/energy.module.css";
import { Choice } from "../metering/controls";
import { ReportBasis } from "../reports/energy-chart";
import { AnnualTable, YearPicker } from "./annual-table";
import { AssessmentDialog, type Selection } from "./assessment-dialog";
import { type AnnualReport, type Filters, kinds, matchesReport, type Report, statuses, yuan } from "./assessments";
import { GroupList } from "./group-list";

const views = { details: "奖惩明细", month: "年度分月", unit: "按考核单位" } as const;
const periods = { year: "全年", range: "月份范围" };
const months = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, `${i + 1} 月`]));

export default function Page() {
  const entry = useBusinessView();
  const { role } = useStation();
  if (entry !== "assessments")
    return (
      <div className={styles.page}>
        <Records />
      </div>
    );
  return (
    <Tabs defaultValue="grouped" className={`${styles.page} min-w-0 gap-4`}>
      <TabsList aria-label="考核视图" className="max-w-full flex-wrap group-data-horizontal/tabs:h-auto">
        <TabsTrigger value="grouped">月度奖惩</TabsTrigger>
        <TabsTrigger value="records">本站明细与汇总</TabsTrigger>
      </TabsList>
      <TabsContent value="grouped" className="min-w-0 space-y-4">
        <PageHeading title="两个细则管理" detail={role === "manager" && "只读"} />
        <GroupList />
      </TabsContent>
      <TabsContent value="records" className="min-w-0">
        <Records />
      </TabsContent>
    </Tabs>
  );
}

function Records() {
  const { station, role, month, update } = useStation();
  const [view, setView] = useState<keyof typeof views>("details");
  const [singleMonth, setSingleMonth] = useState(true);
  const [summaryPeriod, setSummaryPeriod] = useState<keyof typeof periods>("year");
  const [startMonth, setStartMonth] = useState("1");
  const [endMonth, setEndMonth] = useState("12");
  const [filters, setFilters] = useState<Filters>({});
  const [selection, setSelection] = useState<Selection>();
  const year = month.slice(0, 4);
  const annual = view !== "details";
  const period = !annual && singleMonth ? "month" : summaryPeriod;
  const ranged = period === "range";
  const invalid = ranged && Number(startMonth) > Number(endMonth);
  const query = new URLSearchParams(period === "month" ? { month } : { year });
  let periodKey = period === "month" ? month : year;
  let periodLabel = period === "month" ? monthLabel(month) : `${year} 年`;
  if (ranged) {
    query.set("startMonth", startMonth);
    query.set("endMonth", endMonth);
    periodKey = `${year}-${startMonth.padStart(2, "0")}_to_${year}-${endMonth.padStart(2, "0")}`;
    periodLabel = `${year} 年 ${startMonth} 月至 ${endMonth} 月`;
  }
  if (!annual) {
    for (const [key, value] of Object.entries(filters)) {
      if (value) query.set(key, value);
    }
  }
  const base = stationPath(station.id, annual ? "assessments/annual" : "assessments");
  const report = useResource<Report | AnnualReport>(role, invalid ? null : `${base}?${query}`, month);
  const mismatch = report.data !== undefined && !matchesReport(report.data, station.id, query, annual);
  const current = mismatch ? undefined : report.data;
  const error = mismatch ? "奖惩报表与当前电站、时段或筛选条件不符，无法导出，请重试。" : report.error;
  const data = current && "records" in current ? current : undefined;
  const summary = current && "months" in current ? current : undefined;
  const snapshot = isSnapshot(current?.snapshot) ? current.snapshot : undefined;
  const exportPath = snapshot ? `${base}/export?${query}${annual ? `&group=${view}` : ""}&snapshot=${snapshot}` : "";
  const filename = `${station.id}-assessments-${periodKey}${annual ? `-${view}` : ""}.csv`;
  const filtered = Object.values(filters).some(Boolean);
  const units = data?.availableUnits ?? (filters.unit ? [filters.unit] : []);
  function changePeriod(value: string) {
    setSingleMonth(value === "month");
    if (value === "year" || value === "range") setSummaryPeriod(value);
  }
  function changeFilter(key: keyof Filters, value: string) {
    setFilters({ ...filters, [key]: value === "all" ? undefined : value });
  }
  function showRecords(next: Filters, selectedMonth?: string) {
    if (selectedMonth) update({ month: selectedMonth });
    setSingleMonth(Boolean(selectedMonth));
    setFilters(next);
    setView("details");
  }

  return (
    <div className="min-w-0 space-y-4">
      <PageHeading
        title="两个细则考核"
        detail={role === "manager" && "只读"}
        reload={invalid ? undefined : report.reload}
      >
        <Choice
          label={annual ? "汇总时间范围" : "明细时间范围"}
          value={period}
          options={annual ? periods : { month: "按月查看", ...periods }}
          change={changePeriod}
        />
        {period === "month" ? <MonthSelect /> : <YearPicker />}
        {ranged && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Choice label="起始月份" value={startMonth} options={months} change={setStartMonth} />
            至
            <Choice label="截止月份" value={endMonth} options={months} change={setEndMonth} />
            {invalid && (
              <span role="alert" className="text-destructive">
                起始月份不能晚于截止月份。
              </span>
            )}
          </div>
        )}
        <FileButton
          key={exportPath}
          path={exportPath}
          filename={filename}
          disabled={!snapshot || (annual ? !summary?.total.count : !data?.records.length)}
        />
        {period === "month" && role === "operator" && (
          <Button
            disabled={!data?.items.length}
            onClick={() =>
              data &&
              setSelection({
                items: data.items,
                supportsSupplement: data.supportsSupplement,
                supportsOriginal: data.supportsOriginal,
                supportsOriginalItemName: data.supportsOriginalItemName,
                supportsGroupProgress: data.supportsGroupProgress,
                supportsGroupBasis: data.supportsGroupBasis,
              })
            }
          >
            <Plus />
            登记奖惩
          </Button>
        )}
      </PageHeading>
      {current && !snapshot && (
        <p role="status" className="text-muted-foreground text-sm">
          {current.snapshot === undefined
            ? "当前服务未提供奖惩报表快照，仍可查阅记录，暂不能导出 CSV。"
            : "奖惩报表快照格式异常，暂不能导出 CSV，请刷新后重试。"}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <fieldset className="bg-muted flex w-fit max-w-full flex-wrap gap-1 rounded-lg p-1">
          <legend className="sr-only">考核视图</legend>
          {(["details", "month", "unit"] as const).map((name) => (
            <Button
              key={name}
              size="sm"
              variant="ghost"
              aria-pressed={view === name}
              className="aria-pressed:bg-background aria-pressed:shadow-sm"
              onClick={() => setView(name)}
            >
              {name === "month" && summaryPeriod === "range" ? "分月汇总" : views[name]}
            </Button>
          ))}
        </fieldset>
        <ReportBasis label="考核口径">
          <p>{current?.notice ?? "虚构考核台账，金额仅供核对，不参与结算。"}</p>
          <p>筛选和合计按整数台账计算。原单数值在单笔明细及明细导出中单列，原单总额不能累加。</p>
          {role === "operator" && <p>限按月查看时登记奖惩。</p>}
        </ReportBasis>
      </div>
      {period === "month" && role === "operator" && data && !data.items.length && (
        <p role="status" className="text-muted-foreground text-sm">
          本站当月暂无可登记的考核项。
        </p>
      )}
      {!invalid &&
        annual &&
        (summary ? (
          <AnnualTable report={summary} periodLabel={periodLabel} group={view} drill={showRecords} />
        ) : (
          <Pending error={error} reload={report.reload} />
        ))}
      {!invalid && !annual && (
        <section className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="panel-title">奖惩记录</h2>
              {data && (
                <span className="text-muted-foreground text-sm tabular-nums">
                  {periodLabel} · 共 {data.records.length} 笔
                </span>
              )}
            </div>

            {filtered && (
              <Button size="sm" variant="outline" onClick={() => setFilters({})}>
                清空筛选
              </Button>
            )}
          </div>
          <div data-energy-fields="assessments" className="px-4 pb-4 @xl:px-5">
            <div data-energy-field="">
              <span>考核单位</span>
              <Choice
                label="筛选考核单位"
                value={filters.unit ?? "all"}
                options={{ all: "全部单位", ...Object.fromEntries(units.map((unit) => [unit, unit])) }}
                change={(value) => changeFilter("unit", value)}
              />
            </div>
            <div data-energy-field="">
              <span>奖惩类型</span>
              <Choice
                label="筛选奖惩类型"
                value={filters.kind ?? "all"}
                options={{ all: "全部奖惩", ...kinds }}
                change={(value) => changeFilter("kind", value)}
              />
            </div>
            <div data-energy-field="">
              <span>处理状态</span>
              <Choice
                label="筛选处理状态"
                value={filters.status ?? "all"}
                options={{ all: "全部状态", ...statuses }}
                change={(value) => changeFilter("status", value)}
              />
            </div>
          </div>
          {!data && <Pending error={error} reload={report.reload} />}
          {data && !data.records.length && (
            <Empty>{filtered ? "当前时段没有符合筛选条件的记录。" : "该站所选时段暂无奖惩记录。"}</Empty>
          )}
          {data && data.records.length > 0 && (
            <>
              <dl className="grid grid-cols-2 divide-x border-y">
                {(["reward", "penalty"] as const).map((kind) => {
                  const reward = kind === "reward";
                  const Arrow = reward ? ArrowUpRight : ArrowDownRight;
                  const count = data.records.filter((row) => row.kind === kind).length;
                  return (
                    <div key={kind} className="min-w-0 space-y-1.5 p-4 @xl:px-5">
                      <dt className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-[0.8125rem]">
                        <Arrow className={reward ? "size-4 text-(--series-secondary)" : "text-destructive size-4"} />
                        {kinds[kind]}合计 · {count} 笔
                      </dt>
                      <dd className="text-[clamp(1rem,2.1cqi,1.5rem)] font-semibold [overflow-wrap:anywhere] tabular-nums">
                        {yuan(reward ? data.rewardFen : data.penaltyFen)}{" "}
                        <span className="text-muted-foreground text-xs font-normal">元</span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
              <div className="overflow-x-auto">
                <table className="data-table" aria-label={`${periodLabel}奖惩记录`}>
                  <thead>
                    <tr>
                      <th>考核项</th>
                      <th className="hidden @lg:table-cell">奖惩</th>
                      <th className="hidden text-right @2xl:table-cell">考核值</th>
                      <th className="text-right">金额（元）</th>
                      <th className="hidden @lg:table-cell">处理状态</th>
                      <th className="hidden @5xl:table-cell">登记时间</th>
                      <th data-row-actions="">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.records.map((row) => {
                      const review = role === "reviewer" && row.status === "pending";
                      return (
                        <tr key={row.id}>
                          <td className="max-w-64 min-w-28 font-medium wrap-anywhere whitespace-normal">
                            {row.itemName}
                            {row.original && (
                              <div className="text-muted-foreground text-xs">已登记原单 · {row.original.unit}</div>
                            )}
                            {period !== "month" && (
                              <div className="text-muted-foreground mt-1 text-xs">{row.month}</div>
                            )}
                            <div className="text-muted-foreground mt-1 text-xs @lg:hidden">
                              {kinds[row.kind]} · {statuses[row.status]}
                            </div>
                          </td>
                          <td className="hidden @lg:table-cell">
                            <span className={row.kind === "reward" ? "text-(--series-secondary)" : "text-destructive"}>
                              {kinds[row.kind]}
                            </span>
                          </td>
                          <td className="hidden text-right @2xl:table-cell">
                            {number(row.value)} {row.unit}
                          </td>
                          <td className="text-right font-medium">{yuan(row.amountFen)}</td>
                          <td className="hidden @lg:table-cell">
                            <span
                              className={row.status === "pending" ? "text-(--series-primary)" : "text-muted-foreground"}
                            >
                              {statuses[row.status]}
                            </span>
                          </td>
                          <td className="text-muted-foreground hidden @5xl:table-cell">
                            {timestamp(row.registeredAt)}
                          </td>
                          <td data-row-actions="">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-(--series-primary)"
                              aria-label={`${row.month} ${row.itemName} ${kinds[row.kind]} ${yuan(row.amountFen)} 元，${review ? "查看并处理" : "查看明细"}`}
                              onClick={() =>
                                setSelection({
                                  id: row.id,
                                  month: row.month,
                                  version: row.version,
                                  hasOriginal: !!row.original,
                                  supportsOriginal: data.supportsOriginal,
                                  supportsOriginalItemName: data.supportsOriginalItemName,
                                  supportsGroupProgress: data.supportsGroupProgress,
                                  supportsGroupBasis: data.supportsGroupBasis,
                                })
                              }
                            >
                              {review ? "处理" : "查看"}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
      {selection && (
        <AssessmentDialog
          key={"id" in selection ? selection.id : "register"}
          selection={selection}
          close={() => setSelection(undefined)}
          refresh={() => {
            if ("items" in selection && filtered) setFilters({ status: "pending" });
            report.reload();
          }}
        />
      )}
    </div>
  );
}
