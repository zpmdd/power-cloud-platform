"use client";

import { useEffect, useState } from "react";

import dynamic from "next/dynamic";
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
import { useMenuApplication } from "../_components/workspace/menu-application";
import { useSearchTabs } from "../_components/workspace/safety-tabs";
import { statuses as defectStatuses } from "../defects/defects";
import { inspectionScope } from "../inspections/inspection";
import { productionStatusNames } from "../production/production";
import { StationActivity } from "./activity";
import { DefectAttributes, DefectTimes } from "./defect-summary";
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
  if (!data) return <Pending error={error} reload={reload} />;
  const items = annualList(data, station.id, section, year, withdrawals);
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
  const { counts, archived, inMonth, byStatus, selected, planYears, planNames, deviceTypes, planError } = summarize(
    items,
    bucket,
    status,
    query,
    plan,
    tasks ? choice : "",
    tasks ? "" : choice,
  );
  const choices = tasks ? planNames : deviceTypes;
  const retentionLabel = section === "inspections" ? "年度巡检撤派留存" : "年度生产撤派留存";
  const emptyLabel = section === "inspections" ? "有效巡检任务" : "相关记录";
  const resultLabel = section === "defects" ? "最新消缺结果" : "最近填报";
  const peak = Math.max(1, ...counts);
  const planFiltered = plan.year !== "all" || Boolean(plan.from || plan.to);
  const filtered = bucket > 0 || status !== "all" || Boolean(query || choice) || planFiltered;

  function reset() {
    setBucket(0);
    setStatus("all");
    setQuery("");
    setPlan(allPlans);
    setChoice("");
  }

  return (
    <section className="panel overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 p-4 @xl:px-5">
        <div>
          <h2 className="panel-title">
            {year} 年
            {withdrawals ? `撤派留存 ${items.length} 条 · 只读` : `共 ${items.length} 条，已归档 ${archived} 条`}
          </h2>
          <p className="text-muted-foreground mt-1 text-xs">
            {withdrawals && section === "production"
              ? "按撤派前的计划开始日归年、归月，不计入任务清单。"
              : `按${view.date}统计。`}
            {!Array.isArray(data) && `${inspectionScope(data.summary)}。跨日巡检只计一单。`}
            点击月份查看明细，筛选仅影响下方列表。
            {section === "defects" && "搜索时加 # 只查编号。"}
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
              {withdrawals ? "只读" : `已归档 ${selected.filter((item) => item.status === "archived").length} 条`}
            </span>
          </h3>
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(choices.length > 0 || choice) && (
            <Select
              value={choice ? `name:${choice}` : "all"}
              onValueChange={(value) => setChoice(value === "all" ? "" : value.slice(5))}
            >
              <SelectTrigger
                size="sm"
                aria-label={tasks ? `按${choiceLabel}名称筛选` : "按设备类型筛选"}
                title={choice ? nameChoice(choice) : undefined}
                className="max-w-full min-w-0 sm:max-w-56"
              >
                <SelectValue>
                  <span className="truncate whitespace-pre">
                    {choice ? nameChoice(choice) : `全部${choiceLabel}`}
                    {choice && !choices.includes(choice) && "（本年度无记录）"}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" collisionPadding={8} className="max-w-[min(26rem,90vw)]">
                <SelectItem value="all">全部{choiceLabel}</SelectItem>
                {choice && !choices.includes(choice) && (
                  <SelectItem disabled value={`name:${choice}`}>
                    {nameChoice(choice)}（本年度无记录）
                  </SelectItem>
                )}
                {choices.map((name) => (
                  <SelectItem
                    key={name}
                    value={`name:${name}`}
                    textValue={name}
                    className="[overflow-wrap:anywhere] whitespace-pre-wrap"
                  >
                    {nameChoice(name)}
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
              aria-label={`按${searchLabel}筛选`}
              placeholder={searchLabel}
              title={tasks ? "输入关键词查找任务，加 # 只查编号" : "输入关键词查找缺陷，加 # 只查编号"}
            />
          </div>
          {!withdrawals && (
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
          )}
          <Button size="sm" variant="outline" disabled={!filtered} onClick={reset}>
            <RotateCcw />
            重置
          </Button>
        </div>
      </div>
      {selected.length ? (
        <div className="overflow-x-auto">
          <table
            className={
              tasks
                ? "data-table @max-2xl:[&_td]:px-2 @max-2xl:[&_th]:px-2"
                : "data-table @max-3xl:block @max-3xl:[&_tbody]:block @max-3xl:[&_td]:border-0 @max-3xl:[&_td]:py-1"
            }
            aria-label={withdrawals ? retentionLabel : view.label}
          >
            <thead className={tasks ? undefined : "@max-3xl:sr-only"}>
              <tr>
                {tasks && (
                  <th className="hidden @2xl:table-cell">{section === "production" ? "计划起止日期" : view.date}</th>
                )}
                <th>{section === "defects" ? "设备与缺陷 / 编号" : "任务 / 单号"}</th>
                {!tasks && <th>发现与恢复（东八区）</th>}
                <th>当前状态</th>
                <th className="hidden @3xl:table-cell">{withdrawals ? "撤派原因" : resultLabel}</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {selected.map((item) => (
                <tr
                  key={item.id}
                  className={
                    item.defect &&
                    "@max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:border-b @max-3xl:py-2 @max-3xl:last:border-0"
                  }
                >
                  {tasks && (
                    <td className="hidden @2xl:table-cell">
                      <time dateTime={item.day}>{item.day}</time>
                      {item.endDate && (
                        <p className="text-muted-foreground mt-1 text-xs">
                          截止 <time dateTime={item.endDate}>{item.endDate}</time>
                        </p>
                      )}
                    </td>
                  )}
                  <td
                    className={
                      item.defect
                        ? "col-span-full min-w-28 [overflow-wrap:anywhere] whitespace-normal @3xl:max-w-80"
                        : "max-w-80 min-w-28 [overflow-wrap:anywhere] whitespace-normal"
                    }
                  >
                    <p className="line-clamp-2 font-medium">{item.title}</p>
                    <p className="text-muted-foreground mt-1 text-xs tabular-nums select-all">
                      #{item.id}
                      {withdrawals && ` · V${item.version}`}
                    </p>
                    {item.defect && (
                      <div className="mt-1 space-y-1">
                        <p className="text-muted-foreground text-xs leading-5 whitespace-pre-wrap">
                          设备类型 {item.defect.deviceType ?? "未记录"}
                        </p>
                        <DefectAttributes item={item.defect.record} />
                      </div>
                    )}
                    {item.category && <p className="text-muted-foreground mt-1 text-xs">任务类别 {item.category}</p>}
                    {section === "production" && item.planName && (
                      <p className="text-muted-foreground mt-1 text-xs">生产方案 {item.planName}</p>
                    )}
                    {tasks && (
                      <p className="text-muted-foreground mt-1 text-xs tabular-nums @2xl:hidden">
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
                      <div className="text-muted-foreground mt-1 text-xs leading-relaxed">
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
                  <td className="hidden max-w-80 min-w-40 [overflow-wrap:anywhere] whitespace-pre-wrap @3xl:table-cell">
                    <p className="line-clamp-2">
                      {item.retainedInspection
                        ? "查看详情核对撤派原因"
                        : (item.withdrawalReason ?? (item.result || "—"))}
                    </p>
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
    <div className="space-y-5">
      <PageHeading
        title="站内记录"
        detail={`${station.name} · 虚构演示 · ${section === "activity" ? "东八区时间，管理者只读" : "东八区日期，状态以查询时为准"}`}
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
      <Tabs {...tabs.interactions} value={section} onValueChange={tabs.onValueChange} className="min-w-0 gap-4">
        {tabs.destination}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 overflow-x-auto">
            <TabsList aria-label="站内记录类型">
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
