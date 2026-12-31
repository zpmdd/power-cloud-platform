"use client";

import { useEffect, useState } from "react";

import dynamic from "next/dynamic";
import Link from "next/link";

import { ArrowUpRight, Info, Search } from "lucide-react";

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
import { useBusinessView } from "../_components/workspace/business-view";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { useSearchTabs } from "../_components/workspace/safety-tabs";
import { statuses as defectStatuses } from "../defects/defects";
import { inspectionScope } from "../inspections/inspection";
import { RowInfo, useTableRows } from "../organization/list-tools";
import { productionStatusNames } from "../production/production";
import { StationActivity } from "./activity";
import { DefectAttributes, DefectTimes } from "./defect-summary";
import { RecordMonths } from "./record-months";
import { RecordSheet } from "./record-sheet";
import {
  allPlans,
  annualList,
  nameChoice,
  names,
  type Section,
  type Source,
  type Status,
  sections,
  summarize,
} from "./records";

const Exchange = dynamic(() => import("./_exchange/exchange"), {
  loading: () => <p role="status">正在加载本站采集与共享演练…</p>,
});

function Rows({
  data,
  error,
  reload,
  section,
  year,
  withdrawals,
}: {
  data?: Source;
  error?: string;
  reload: () => void;
  section: Section;
  year: string;
  withdrawals: boolean;
}) {
  const { station } = useStation();
  const [bucket, setBucket] = useState(0);
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState(allPlans);
  const [choice, setChoice] = useState("");
  const tasks = section !== "defects";
  const view = sections[section];
  const { choiceLabel, searchLabel } = view;
  const items = data && annualList(data, station.id, section, year, withdrawals);
  const { counts, archived, inMonth, byStatus, selected, planYears, planNames, deviceTypes, planError } = summarize(
    items ?? [],
    bucket,
    status,
    query,
    plan,
    tasks ? choice : "",
    tasks ? "" : choice,
  );
  const { visible, first, pager } = useTableRows(selected, {});
  if (!data) return <Pending error={error} reload={reload} />;
  if (!items) return <Pending error="记录与本站或所选范围不符，请核对原件后重新加载。" reload={reload} />;
  if (withdrawals && !Array.isArray(data) && data.summary.issuedCount === undefined)
    return <Empty>本年度未单列巡检撤派留存，可在巡检任务页按原号核对。</Empty>;
  const options =
    section === "defects"
      ? defectStatuses
      : {
          ...statusNames,
          ...(items.some((item) => item.status === "withdrawalUnverified") && {
            withdrawalUnverified: productionStatusNames.withdrawalUnverified,
          }),
        };
  const choices = tasks ? planNames : deviceTypes;
  const retentionLabel = section === "inspections" ? "年度巡检撤派留存" : "年度生产撤派留存";
  const emptyLabel = section === "inspections" ? "有效巡检任务" : "相关记录";
  const resultLabel = section === "defects" ? "最新消缺结果" : "最近填报";
  const planFiltered = plan.year !== "all" || Boolean(plan.from || plan.to);
  const filtered = bucket > 0 || status !== "all" || Boolean(query || choice) || planFiltered;

  function reset() {
    first();
    setBucket(0);
    setStatus("all");
    setQuery("");
    setPlan(allPlans);
    setChoice("");
  }

  return (
    <section className="panel @container min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <h2 className="panel-title">
          按{withdrawals && section === "production" ? "撤派前计划开始日" : view.date}统计
        </h2>
        <div className="flex flex-wrap items-center gap-x-3 tabular-nums">
          {Array.isArray(data) ? <span>共 {items.length} 条</span> : <span>{inspectionScope(data.summary)}</span>}
          <span className="text-muted-foreground">
            {withdrawals ? "只读 · 不计入有效任务" : `已归档 ${archived} 条`}
          </span>
          {section === "inspections" && (
            <RowInfo label="巡检日期范围" icon={<Info aria-hidden />}>
              先按派单日归年。计划起止日取相交区间，含首尾，筛选时排除计划日期缺失或异常的记录。
            </RowInfo>
          )}
        </div>
      </header>
      {items.length > 0 && (
        <RecordMonths
          counts={counts}
          selected={bucket}
          select={(month) => {
            first();
            setBucket(month);
          }}
        />
      )}
      <div className="[&_label]:text-muted-foreground mt-3 grid grid-cols-1 items-end gap-3 border-t p-4 @min-[500px]:grid-cols-2 @min-[820px]:grid-cols-3 [&_button[role=combobox]]:h-auto [&_button[role=combobox]]:min-h-[36px] [&_button[role=combobox]]:w-full [&_button[role=combobox]]:py-[3px] [&_input]:h-[36px] [&_label]:text-[length:var(--work-label)]">
        {section === "inspections" && (
          <>
            <div className="grid min-w-0 gap-1">
              <label htmlFor="records-plan-year">计划开始年度</label>
              <Select
                value={plan.year}
                onValueChange={(year) => {
                  first();
                  setPlan({ ...plan, year });
                }}
              >
                <SelectTrigger id="records-plan-year" aria-label="按计划开始年度筛选">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">全部计划年度</SelectItem>
                  {planYears.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value} 年
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {(["from", "to"] as const).map((key) => (
              <label key={key} htmlFor={`records-plan-${key}`} className="grid min-w-0 gap-1">
                {key === "from" ? "计划查询起始日" : "计划查询结束日"}
                <Input
                  id={`records-plan-${key}`}
                  type="date"
                  max="9999-12-31"
                  className="text-foreground w-full min-w-0 tabular-nums"
                  value={plan[key]}
                  aria-invalid={Boolean(planError)}
                  onChange={(event) => {
                    first();
                    setPlan({ ...plan, [key]: event.target.value });
                  }}
                />
              </label>
            ))}
          </>
        )}
        {(choices.length > 0 || choice) && (
          <div className="grid min-w-0 gap-1">
            <label htmlFor="records-choice">{choiceLabel}</label>
            <Select
              value={choice ? `name:${choice}` : "all"}
              onValueChange={(value) => {
                first();
                setChoice(value === "all" ? "" : value.slice(5));
              }}
            >
              <SelectTrigger
                id="records-choice"
                aria-label={tasks ? `按${choiceLabel}名称筛选` : "按设备类型筛选"}
                title={choice ? nameChoice(choice) : undefined}
                className="min-w-0 text-left *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0"
              >
                <SelectValue>
                  <span className="wrap-anywhere whitespace-pre-wrap">
                    {choice ? nameChoice(choice) : `全部${choiceLabel}`}
                    {choice && !choices.includes(choice) && "（本年度无记录）"}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent
                position="popper"
                collisionPadding={8}
                className="max-w-[min(max(26rem,var(--radix-select-trigger-width)),calc(100vw-1rem))] [&_[data-slot=select-item]>span:last-child]:min-w-0"
              >
                <SelectItem value="all">全部{choiceLabel}</SelectItem>
                {choice && !choices.includes(choice) && (
                  <SelectItem disabled value={`name:${choice}`} className="wrap-anywhere whitespace-pre-wrap">
                    {nameChoice(choice)}（本年度无记录）
                  </SelectItem>
                )}
                {choices.map((name) => (
                  <SelectItem
                    key={name}
                    value={`name:${name}`}
                    textValue={name}
                    className="wrap-anywhere whitespace-pre-wrap"
                  >
                    {nameChoice(name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid min-w-0 gap-1">
          <label htmlFor="records-keyword">关键词（# 仅查编号）</label>
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-[16px] -translate-y-1/2" />
            <Input
              id="records-keyword"
              type="search"
              className="pl-[32px]"
              value={query}
              onChange={(event) => {
                first();
                setQuery(event.target.value);
              }}
              aria-label={`按${searchLabel}筛选`}
              placeholder={searchLabel}
              title={searchLabel}
            />
          </div>
        </div>
        {!withdrawals && (
          <div className="grid min-w-0 gap-1">
            <label htmlFor="records-status">当前状态</label>
            <Select
              value={status}
              onValueChange={(value) => {
                first();
                setStatus(value);
              }}
            >
              <SelectTrigger id="records-status" aria-label="筛选当前状态">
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
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3">
        {planError && (
          <p role="alert" className="text-destructive text-sm">
            {planError}
          </p>
        )}
        {!planError && filtered && (
          <h3 className="flex flex-wrap items-baseline gap-x-2 font-medium tabular-nums" aria-live="polite">
            {bucket ? `${bucket} 月` : "全年"}筛选结果 · {selected.length} 条
            {!withdrawals && (
              <span className="text-muted-foreground font-normal">
                已归档 {selected.filter((item) => item.status === "archived").length} 条
              </span>
            )}
          </h3>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-[36px]"
            disabled={!bucket}
            onClick={() => {
              first();
              setBucket(0);
            }}
          >
            查看全年
          </Button>
          <Button size="sm" variant="outline" className="h-[36px]" disabled={!filtered} onClick={reset}>
            重置
          </Button>
        </div>
      </div>
      {selected.length ? (
        <>
          <div className="overflow-x-auto">
            <table
              className="data-table @max-3xl:block @max-3xl:[&_tbody]:block @max-3xl:[&_td]:border-0 @max-3xl:[&_td]:py-1"
              aria-label={withdrawals ? retentionLabel : view.label}
            >
              <thead className="@max-3xl:sr-only">
                <tr>
                  {tasks && (
                    <th className="hidden @3xl:table-cell">{section === "production" ? "计划起止日期" : view.date}</th>
                  )}
                  <th>{section === "defects" ? "设备与缺陷 / 编号" : "任务 / 单号"}</th>
                  {!tasks && <th>发现与恢复（东八区）</th>}
                  <th>当前状态</th>
                  <th>{withdrawals ? "撤派原因" : resultLabel}</th>
                  <th className="w-[84px] text-center">操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((item) => (
                  <tr
                    key={item.id}
                    className="@max-3xl:grid @max-3xl:h-auto @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:border-b @max-3xl:py-2 @max-3xl:last:border-0"
                  >
                    {tasks && (
                      <td className="hidden @3xl:table-cell">
                        <time dateTime={item.day}>{item.day}</time>
                        {item.endDate && (
                          <p className="text-muted-foreground mt-1 text-[length:var(--work-label)]">
                            截止 <time dateTime={item.endDate}>{item.endDate}</time>
                          </p>
                        )}
                      </td>
                    )}
                    <td className="col-span-full min-w-0 wrap-anywhere whitespace-normal @3xl:max-w-80">
                      <p className="font-medium">{item.title}</p>
                      <p className="text-muted-foreground mt-1 text-[length:var(--work-label)] tabular-nums select-all">
                        #{item.id}
                        {withdrawals && ` · V${item.version}`}
                      </p>
                      {item.defect && (
                        <div className="mt-1 space-y-1">
                          <p className="text-muted-foreground leading-5 whitespace-pre-wrap text-[length:var(--work-label)]">
                            设备类型 {item.defect.deviceType ?? "未记录"}
                          </p>
                          <DefectAttributes item={item.defect.record} />
                        </div>
                      )}
                      {item.category && (
                        <p className="text-muted-foreground mt-1 text-[length:var(--work-label)]">
                          任务类别 {item.category}
                        </p>
                      )}
                      {section === "production" && item.planName && (
                        <p className="text-muted-foreground mt-1 text-[length:var(--work-label)]">
                          生产方案 {item.planName}
                        </p>
                      )}
                      {tasks && (
                        <p className="text-muted-foreground mt-1 text-[length:var(--work-label)] tabular-nums @3xl:hidden">
                          {item.inspectionPlan && "派单日 "}
                          <time dateTime={item.day}>{item.day}</time>
                          {item.endDate && (
                            <span className="block">
                              截止 <time dateTime={item.endDate}>{item.endDate}</time>
                            </span>
                          )}
                        </p>
                      )}
                      {item.inspectionPlan && (
                        <div className="text-muted-foreground mt-1 leading-relaxed text-[length:var(--work-label)]">
                          <p>
                            计划日期 {item.inspectionPlan.period.label} · 周期 {item.inspectionPlan.cycle}
                          </p>
                          <p>工作计划 {item.inspectionPlan.workPlan}</p>
                        </div>
                      )}
                    </td>
                    {item.defect && (
                      <td className="col-span-full @3xl:w-72">
                        <DefectTimes item={item.defect.record} />
                      </td>
                    )}
                    <td className={item.status === "archived" ? "text-(--series-secondary)" : "font-medium"}>
                      {Object.hasOwn(names, item.status) ? names[item.status] : "状态不明"}
                    </td>
                    <td className="wrap-anywhere whitespace-pre-wrap @max-3xl:order-last @max-3xl:col-span-full @3xl:max-w-80 @3xl:min-w-40">
                      <p>
                        <span className="text-muted-foreground @3xl:hidden">
                          {withdrawals ? "撤派原因" : resultLabel} ·{" "}
                        </span>
                        {item.retainedInspection ? "见原单详情" : (item.withdrawalReason ?? (item.result || "—"))}
                      </p>
                    </td>
                    <td className="text-center">
                      <RecordSheet item={item} section={section} reload={reload} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pager}
        </>
      ) : (
        !planError && (
          <Empty>
            {items.length
              ? "没有符合当前筛选条件的记录"
              : `本站 ${year} 年暂无${withdrawals ? "已核实的撤派记录" : emptyLabel}`}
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
  const view = useBusinessView();
  const { station, role, actorId, username } = useStation();
  if (view !== "exchange") return <Records />;
  return (
    <div className="min-w-0 space-y-4">
      <PageHeading title="采集与共享" detail={null} />
      <Exchange key={JSON.stringify([station.id, role, actorId, username])} />
    </div>
  );
}

function Records() {
  const { station, role, month, actorId, username } = useStation();
  const [tab, setTab] = useState<Section | "activity" | "exchange" | null>(null);
  const checking = useMenuApplication()?.status?.checking;
  // 首次直达先让菜单定位，避免提前读取年度生产。手选和已定位的页签优先。
  useEffect(() => {
    if (checking && window.location.search.startsWith("?menu=search-")) return;
    setTab((current) => current ?? "production");
  }, [checking]);
  const [year, setYear] = useState(month.slice(0, 4));
  const [showWithdrawals, setShowWithdrawals] = useState(false);
  const section = !tab || (tab === "activity" && role !== "manager") ? "production" : tab;
  const withdrawals = (section === "production" || section === "inspections") && showWithdrawals;
  const tabs = useSearchTabs("records", section, (value) => {
    setShowWithdrawals(false);
    setTab(value as typeof tab);
  });
  const view = !tab || section === "activity" || section === "exchange" ? null : sections[section];
  const url = {
    production: `production/${withdrawals ? "withdrawals" : "tasks"}?year=${year}`,
    inspections: `inspections?year=${year}`,
    defects: "defects",
    activity: null,
    exchange: null,
  }[section];
  const response = useResource<Source>(role, tab && url ? stationPath(station.id, url) : null);
  if (tabs.pending) return tabs.pending;
  return (
    <div className="@container min-w-0 space-y-4">
      <PageHeading title="站内记录" detail={null} reload={view ? response.reload : undefined}>
        {view && (
          <Button variant="outline" asChild>
            <Link href={view.href}>
              {view.link}
              <ArrowUpRight />
            </Link>
          </Button>
        )}
      </PageHeading>
      <Tabs {...tabs.interactions} value={section} onValueChange={tabs.onValueChange} className="min-w-0 gap-4">
        {tabs.destination}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-full min-w-0">
            <TabsList
              aria-label="站内记录类型"
              className="max-w-full flex-wrap gap-1 group-data-horizontal/tabs:h-auto [&_button]:h-auto [&_button]:min-h-[32px] [&_button]:text-[length:var(--work-body)]"
            >
              {(Object.keys(sections) as Section[]).map((k) => (
                <TabsTrigger key={k} value={k}>
                  {sections[k].label}
                </TabsTrigger>
              ))}
              {role === "manager" && <TabsTrigger value="activity">本站操作记录</TabsTrigger>}
              <TabsTrigger value="exchange">采集与共享</TabsTrigger>
            </TabsList>
          </div>
          {view && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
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
          {section === "activity" && <StationActivity key={station.id} />}
          {section === "exchange" && <Exchange key={JSON.stringify([station.id, role, actorId, username])} />}
          {section !== "activity" && section !== "exchange" && (
            <>
              {(section === "production" || section === "inspections") && (
                <div className="mb-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={withdrawals ? "outline" : "default"}
                    aria-pressed={!withdrawals}
                    onClick={() => setShowWithdrawals(false)}
                  >
                    任务清单
                  </Button>
                  <Button
                    size="sm"
                    variant={withdrawals ? "default" : "outline"}
                    aria-pressed={withdrawals}
                    onClick={() => setShowWithdrawals(true)}
                  >
                    撤派留存
                  </Button>
                </div>
              )}
              <Rows
                key={`${station.id}:${section}:${year}:${withdrawals}`}
                section={section}
                year={year}
                withdrawals={withdrawals}
                {...response}
              />
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
