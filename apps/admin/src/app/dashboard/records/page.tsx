"use client";

import { useState } from "react";

import Link from "next/link";

import { ArrowUpRight, RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { statusNames } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { statuses as defectStatuses } from "../defects/defects";
import { StationActivity } from "./activity";
import { RecordSheet } from "./record-sheet";
import {
  allPlans,
  annualRows,
  names,
  planChoice,
  type Section,
  type Source,
  type Status,
  sections,
  summarize,
} from "./records";

function Rows({
  data,
  error,
  reload,
  section,
  year,
}: {
  data?: Source;
  error?: string;
  reload: () => void;
  section: Section;
  year: string;
}) {
  const { station } = useStation();
  const [bucket, setBucket] = useState(0);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState(allPlans);
  const [planName, setPlanName] = useState("");
  const planLabel = section === "inspections" ? "工作计划" : "生产方案";
  const tasks = section !== "defects";
  const view = sections[section];
  const options = section === "defects" ? defectStatuses : statusNames;
  if (!data) return <Pending error={error} reload={reload} />;
  const items = annualRows(data, station.id, section, year);
  if (!items) return <Pending error="记录与当前站点或业务类型不符，请重新加载。" reload={reload} />;
  const { counts, archived, inMonth, byStatus, selected, planYears, planNames, planError } = summarize(
    items,
    bucket,
    status,
    query,
    plan,
    planName,
  );
  const peak = Math.max(1, ...counts);
  const planFiltered = plan.year !== "all" || Boolean(plan.from || plan.to);
  const filtered = bucket > 0 || status !== "all" || Boolean(query || planName) || planFiltered;

  function reset() {
    setBucket(0);
    setStatus("all");
    setQuery("");
    setPlan(allPlans);
    setPlanName("");
  }

  return (
    <section className="panel overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 p-4 @xl:px-5">
        <div>
          <h2 className="panel-title">
            {year} 年共 {items.length} 条，已归档 {archived} 条
          </h2>
          <p className="text-muted-foreground mt-1 text-xs">
            按{view.date}统计。{section === "inspections" && "跨日巡检只计一单。"}
            点击月份查看明细，筛选仅影响下方列表。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setBucket(0)} disabled={!bucket}>
          查看全年
        </Button>
      </header>
      <div className="overflow-x-auto border-y">
        <fieldset className="grid min-w-[30rem] grid-cols-12 gap-1 p-3" aria-label="按月筛选记录">
          {counts.map((count, i) => {
            const month = i + 1;
            return (
              <button
                key={month}
                type="button"
                aria-pressed={bucket === month}
                aria-label={`${month} 月，${count} 条`}
                onClick={() => setBucket(bucket === month ? 0 : month)}
                className="text-muted-foreground hover:bg-muted flex flex-col items-center gap-1 rounded-md py-2 text-xs tabular-nums transition-colors aria-pressed:bg-blue-500/10 aria-pressed:text-(--series-primary)"
              >
                <span className="font-medium">{count}</span>
                <span className="flex h-16 w-3/5 max-w-12 items-end border-b">
                  <span
                    className="w-full rounded-t-sm bg-(--series-primary)"
                    style={{ height: `${(count / peak) * 100}%` }}
                  />
                </span>
                {month} 月
              </button>
            );
          })}
        </fieldset>
      </div>
      {section === "inspections" && (
        <fieldset aria-label="在当前派单年度内筛选巡检计划" className="min-w-0 space-y-2 px-4 pt-3 text-xs @xl:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={plan.year} onValueChange={(year) => setPlan({ ...plan, year })}>
              <SelectTrigger size="sm" aria-label="按计划开始年度筛选">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">全部计划年度</SelectItem>
                {planYears.map((value) => (
                  <SelectItem key={value} value={value}>
                    计划年度 {value} 年
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {(["from", "to"] as const).map((key) => (
              <label key={key} htmlFor={`records-plan-${key}`} className="flex items-center gap-2">
                {key === "from" ? "计划查询起始日" : "计划查询结束日"}
                <Input
                  id={`records-plan-${key}`}
                  type="date"
                  max="9999-12-31"
                  className="h-8 w-auto text-xs tabular-nums"
                  value={plan[key]}
                  aria-invalid={Boolean(planError)}
                  onChange={(event) => setPlan({ ...plan, [key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <p className="text-muted-foreground">
            仅查 {year} 年派单。计划年度按开始日归属，日期范围按交集筛选，含首尾两日。
            {planFiltered && "未记录计划日期或日期异常的任务不参与本次筛选。"}
          </p>
        </fieldset>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 @xl:px-5">
        {planError ? (
          <p role="alert" className="text-destructive text-sm">
            {planError}
          </p>
        ) : (
          <h3 className="text-sm font-medium tabular-nums" aria-live="polite">
            {bucket ? `${bucket} 月` : "全年"}明细 · {selected.length} 条
            <span className="text-muted-foreground ml-2 text-xs font-normal">
              已归档 {selected.filter((item) => item.status === "archived").length} 条
            </span>
          </h3>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {tasks && (planNames.length > 0 || planName) && (
            <Select
              value={planName ? `name:${planName}` : "all"}
              onValueChange={(value) => setPlanName(value === "all" ? "" : value.slice(5))}
            >
              <SelectTrigger
                size="sm"
                aria-label={`按${planLabel}名称筛选`}
                title={planName ? planChoice(planName) : undefined}
                className="max-w-full min-w-0 sm:max-w-56"
              >
                <SelectValue>
                  <span className="truncate whitespace-pre">
                    {planName ? planChoice(planName) : `全部${planLabel}`}
                    {planName && !planNames.includes(planName) && "（本年度无记录）"}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" collisionPadding={8} className="max-w-[min(26rem,90vw)]">
                <SelectItem value="all">全部{planLabel}</SelectItem>
                {planName && !planNames.includes(planName) && (
                  <SelectItem disabled value={`name:${planName}`}>
                    {planChoice(planName)}（本年度无记录）
                  </SelectItem>
                )}
                {planNames.map((name) => (
                  <SelectItem
                    key={name}
                    value={`name:${name}`}
                    className="[overflow-wrap:anywhere] whitespace-pre-wrap"
                  >
                    {planChoice(name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="relative min-w-0 flex-[1_1_14rem]">
            <Search className="text-muted-foreground pointer-events-none absolute top-1.5 left-2 size-4" />
            <Input
              type="search"
              className="h-7 pl-7 text-xs"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={tasks ? `按编号、任务名或${planLabel}筛选` : "按完整编号或部分编号筛选"}
              placeholder={tasks ? `编号、任务名或${planLabel}` : "输入完整编号或部分编号"}
              title={tasks ? "输入关键词查找任务，加 # 只查编号" : undefined}
            />
          </div>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger size="sm" aria-label="筛选当前状态">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部状态（{inMonth}）</SelectItem>
              {Object.entries(options).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}（{byStatus[key as Status] ?? 0}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" disabled={!filtered} onClick={reset}>
            <RotateCcw />
            重置
          </Button>
        </div>
      </div>
      {selected.length ? (
        <div className="overflow-x-auto">
          <table className="data-table @max-2xl:[&_td]:px-2 @max-2xl:[&_th]:px-2" aria-label={view.label}>
            <thead>
              <tr>
                <th className="hidden @2xl:table-cell">{section === "production" ? "计划起止日期" : view.date}</th>
                <th>{section === "defects" ? "设备与缺陷 / 编号" : "任务 / 单号"}</th>
                <th>当前状态</th>
                <th className="hidden @3xl:table-cell">{section === "defects" ? "最新消缺结果" : "最近填报"}</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {selected.map((item) => (
                <tr key={item.id}>
                  <td className="hidden @2xl:table-cell">
                    <time dateTime={item.day}>{item.day}</time>
                    {item.endDate && (
                      <p className="text-muted-foreground mt-1 text-xs">
                        截止 <time dateTime={item.endDate}>{item.endDate}</time>
                      </p>
                    )}
                  </td>
                  <td className="max-w-80 min-w-28 [overflow-wrap:anywhere] whitespace-normal">
                    <p className="line-clamp-2 font-medium">{item.title}</p>
                    <p className="text-muted-foreground mt-1 text-xs tabular-nums select-all">#{item.id}</p>
                    {section === "production" && item.planName && (
                      <p className="text-muted-foreground mt-1 text-xs">生产方案 {item.planName}</p>
                    )}
                    <p className="text-muted-foreground mt-1 text-xs tabular-nums @2xl:hidden">
                      {item.inspectionPlan && "派单日 "}
                      <time dateTime={item.day}>{item.day}</time>
                      {item.endDate && (
                        <span className="block">
                          截止 <time dateTime={item.endDate}>{item.endDate}</time>
                        </span>
                      )}
                    </p>
                    {item.inspectionPlan && (
                      <div className="text-muted-foreground mt-1 text-xs leading-relaxed">
                        <p>
                          计划日期 {item.inspectionPlan.period.label} · 周期 {item.inspectionPlan.cycle}
                        </p>
                        <p>工作计划 {item.inspectionPlan.workPlan}</p>
                      </div>
                    )}
                  </td>
                  <td className={item.status === "archived" ? "text-(--series-secondary)" : "font-medium"}>
                    {names[item.status]}
                  </td>
                  <td className="hidden max-w-80 min-w-40 [overflow-wrap:anywhere] whitespace-pre-wrap @3xl:table-cell">
                    <p className="line-clamp-2">{item.result || "—"}</p>
                  </td>
                  <td className="text-right">
                    <RecordSheet item={item} section={section} reload={reload} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        !planError && (
          <Empty>
            {items.length ? "没有符合当前筛选条件的记录" : `本站 ${year} 年暂无相关记录`}
            {filtered && (
              <Button variant="outline" size="sm" onClick={reset}>
                清除筛选
              </Button>
            )}
          </Empty>
        )
      )}
    </section>
  );
}

export default function Page() {
  const { station, role, month } = useStation();
  const [tab, setTab] = useState<Section | "activity">("production");
  const [year, setYear] = useState(month.slice(0, 4));
  const section = tab === "activity" && role !== "manager" ? "production" : tab;
  const view = section === "activity" ? null : sections[section];
  const url = {
    production: `production/tasks?year=${year}`,
    inspections: `inspections?year=${year}`,
    defects: "defects",
    activity: null,
  }[section];
  const response = useResource<Source>(role, url && stationPath(station.id, url));
  return (
    <div className="space-y-5">
      <PageHeading
        title="站内记录"
        detail={`${station.name} · 虚构演示 · ${view ? "东八区日期，状态以查询时为准" : "东八区时间，管理者只读"}`}
        reload={view ? response.reload : undefined}
      >
        {view && (
          <Button variant="outline" asChild>
            <Link href={view.href}>
              {view.link}
              <ArrowUpRight />
            </Link>
          </Button>
        )}
      </PageHeading>
      <Tabs value={section} onValueChange={(value) => setTab(value as typeof tab)} className="min-w-0 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 overflow-x-auto">
            <TabsList aria-label="站内记录类型">
              {(Object.keys(sections) as Section[]).map((k) => (
                <TabsTrigger key={k} value={k}>
                  {sections[k].label}
                </TabsTrigger>
              ))}
              {role === "manager" && <TabsTrigger value="activity">本站操作记录</TabsTrigger>}
            </TabsList>
          </div>
          {view && (
            <div className="flex items-center gap-2 text-sm">
              <Button
                size="sm"
                variant="outline"
                disabled={year === "1000"}
                onClick={() => setYear(String(Number(year) - 1))}
              >
                上一年
              </Button>
              <span className="font-medium tabular-nums">
                {section === "inspections" && "派单年度 "}
                {year} 年
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={year === "9999"}
                onClick={() => setYear(String(Number(year) + 1))}
              >
                下一年
              </Button>
            </div>
          )}
        </div>
        <TabsContent value={section} className="min-w-0">
          {section === "activity" ? (
            <StationActivity key={station.id} />
          ) : (
            <Rows key={section + year} section={section} year={year} {...response} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
