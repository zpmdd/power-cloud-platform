import { type ReactNode, useState } from "react";

import { CircleCheck, CircleDashed, PencilLine, Plus, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot, stationPath } from "@/lib/api";
import { monthLabel, timestamp } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Choice, type ChoiceOption } from "./choice";
import { selectedDraft } from "./draft";
import { type FilterPanel, FilterTools, useFilterPanel } from "./filter-tools";
import type { Report } from "./report";
import { isReviewSummary, type ReviewOrigin, type ReviewSummary, reviewStages } from "./review";

export type Summary = {
  id: string;
  project: string;
  month: string;
  version: number;
  templateVersion: number;
  status: "draft" | "withdrawn" | "submitted";
  total: number;
  filled: number;
  issues: number;
  updatedAt: string;
  review?: ReviewSummary | null;
};

export function ReviewStage({ review }: { review?: ReviewSummary | null }) {
  if (!isReviewSummary(review)) {
    return (
      <span className="text-muted-foreground text-xs">{review === undefined ? "暂不支持复核" : "复核记录待核实"}</span>
    );
  }
  const color = {
    pending: "text-(--series-primary) bg-(--series-primary)/10",
    returned: "text-destructive bg-destructive/10",
    confirmed: "text-(--series-secondary) bg-(--series-secondary)/10",
  }[review.status];
  return (
    <span className={`inline-flex rounded-md px-2 py-1 text-xs font-medium ${color}`}>
      {reviewStages[review.status]}
    </span>
  );
}

export function Status({ value }: { value: Summary["status"] | "pending" }) {
  const label = { pending: "待填报", draft: "草稿", withdrawn: "已撤回", submitted: "已提交" }[value];
  const Icon = value === "submitted" ? CircleCheck : CircleDashed;
  const color = {
    pending: "text-muted-foreground",
    draft: "text-(--series-primary)",
    withdrawn: "text-muted-foreground",
    submitted: "text-(--series-secondary)",
  }[value];
  return (
    <span className={`inline-flex items-center gap-1 text-[0.8125rem] ${color}`}>
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

export type Answer = { id: string; result: string; note: string };
export type Item = Answer & {
  categoryId: string;
  name: string;
  category: string;
  version: number;
  categoryVersion: number;
};

export function ItemResult({ result }: { result: string }) {
  if (result === "issue")
    return (
      <span className="inline-flex items-center gap-1 font-medium text-red-800 dark:text-red-200">
        <TriangleAlert aria-hidden className="size-3.5" />
        异常
      </span>
    );
  if (result === "ok") return <span className="text-(--series-secondary)">正常</span>;
  return <span className="text-muted-foreground">待填</span>;
}

export function SnapshotIds({ item }: { item: Item }) {
  return (
    <div className="text-muted-foreground flex flex-wrap gap-x-4 text-xs leading-5 [overflow-wrap:anywhere]">
      <span>项目编号 {item.id}</span>
      <span>类别编号 {item.categoryId}</span>
    </div>
  );
}

export function MatchedItems({ items }: { items: Item[] }) {
  return (
    <ul className="min-w-56 divide-y [overflow-wrap:anywhere] whitespace-normal">
      {items.map((item) => (
        <li key={item.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
          <p className="text-muted-foreground text-xs">
            {item.category} · 类别 V{item.categoryVersion} · 项目 V{item.version}
          </p>
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-medium">{item.name}</span>
            <span className="shrink-0">
              <ItemResult result={item.result} />
            </span>
          </div>
          <SnapshotIds item={item} />
          {item.note && <p className="text-muted-foreground whitespace-pre-wrap">{item.note}</p>}
        </li>
      ))}
    </ul>
  );
}

type Totals = {
  total: number;
  filled: number;
  ok: number;
  issues: number;
  unfilled: number;
  completionRate: number | null;
};
type HistoricalName = { id: string; names: string[] };
type Archive = {
  stationId: string;
  snapshot?: string;
  options: {
    projects: string[];
    months: string[];
    reviewStatuses?: string[];
    categories: HistoricalName[];
    items: (HistoricalName & { categoryIds: string[] })[];
  };
  reports: (Summary & { stationId: string; matched: Totals; matchingItems?: Item[] })[];
  summary?: Totals & {
    reportCount: number;
    categories: (Totals & { categoryId: string; category: string; reports: { id: string; month: string }[] })[];
  };
};
type Filters = Partial<
  Record<"project" | "month" | "year" | "status" | "reviewStatus" | "categoryId" | "itemId" | "q", string>
>;
export type HistoryLink = { field: "categoryId" | "itemId"; id: string; name: string };
export type Match = {
  editDraft?: boolean;
  reportId: string;
  month?: string;
  categoryId?: string;
  itemId?: string;
  itemIds?: string[];
  origin?: ReviewOrigin;
};

const stages = Object.entries(reviewStages);
function supportsStages(options?: Archive["options"]) {
  const available = options?.reviewStatuses;
  return Array.isArray(available) && stages.every(([key]) => available.includes(key));
}

// 复核可以改变筛选范围，但不会改变已提交月表中的检查结果。
function completeCounts(counts?: Totals | null) {
  return (
    counts != null &&
    Number.isSafeInteger(counts.total) &&
    counts.total >= 0 &&
    counts.filled === counts.total &&
    Number.isSafeInteger(counts.issues) &&
    counts.issues >= 0 &&
    counts.issues <= counts.total &&
    counts.ok === counts.total - counts.issues &&
    counts.unfilled === 0 &&
    counts.completionRate === (counts.total ? 100 : null)
  );
}

type MatchedGroup = { total: number; issues: number; reports: Set<string> };

// 历史目录允许同编号改名，也允许不同编号同名，因此按当时的编号和名称成对核对。
function groupKey(item: { categoryId: string; category: string }) {
  return JSON.stringify([item.categoryId, item.category]);
}

function collectMatches(row: Archive["reports"][number], filters: Filters, groups: Map<string, MatchedGroup>) {
  if (!Array.isArray(row.matchingItems) || row.matchingItems.length !== row.matched.total) return false;
  const items: (Item | null)[] = row.matchingItems;
  const seen = new Set<string>();
  let issues = 0;
  for (const item of items) {
    if (!item?.id || !item.categoryId || !item.category || seen.has(item.id)) return false;
    if (filters.itemId && item.id !== filters.itemId) return false;
    if (filters.categoryId && item.categoryId !== filters.categoryId) return false;
    if (item.result !== "issue" && item.result !== "ok") return false;
    seen.add(item.id);
    const key = groupKey(item);
    const group = groups.get(key) ?? { total: 0, issues: 0, reports: new Set<string>() };
    group.reports.add(row.id);
    group.total++;
    if (item.result === "issue") {
      issues++;
      group.issues++;
    }
    groups.set(key, group);
  }
  return issues === row.matched.issues;
}

function matchesSubmitted(data: Archive, filters: Filters) {
  const { summary } = data;
  if (!summary) return !filters.reviewStatus;
  if (!completeCounts(summary) || !Array.isArray(summary.categories)) return false;
  const submitted = new Map<string, string>();
  const scoped = filters.itemId || filters.categoryId || filters.q;
  const detailed =
    (scoped && supportsStages(data.options)) || data.reports.some((row) => row.matchingItems !== undefined);
  const groups = new Map<string, MatchedGroup>();
  let total = 0;
  let issues = 0;
  for (const row of data.reports) {
    if (row.status !== "submitted") continue;
    const { matched } = row;
    if (!row.id || !row.month || submitted.has(row.id) || !completeCounts(matched) || !matched.total) return false;
    if (matched.total > row.total || matched.issues > row.issues) return false;
    if (!scoped && (matched.total !== row.total || matched.issues !== row.issues)) return false;
    if (detailed && !collectMatches(row, filters, groups)) return false;
    submitted.set(row.id, row.month);
    total += matched.total;
    issues += matched.issues;
  }
  if (summary.reportCount !== submitted.size || summary.total !== total || summary.issues !== issues) return false;

  // 同一月份可出现在多个类别下，每个原表入口都必须指回当前结果中的同一份月表。
  const linked = new Set<string>();
  const seen = new Set<string>();
  for (const group of summary.categories) {
    if (!completeCounts(group) || !Array.isArray(group.reports) || !group.reports.length) return false;
    if (filters.categoryId && group.categoryId !== filters.categoryId) return false;
    const key = groupKey(group);
    if (!group.categoryId || !group.category || seen.has(key)) return false;
    seen.add(key);
    const expected = groups.get(key);
    if (
      detailed &&
      (!expected ||
        expected.total !== group.total ||
        expected.issues !== group.issues ||
        expected.reports.size !== group.reports.length)
    )
      return false;
    const inGroup = new Set<string>();
    const refs: ({ id: string; month: string } | null)[] = group.reports;
    for (const ref of refs) {
      if (!ref?.id || !ref.month || inGroup.has(ref.id) || submitted.get(ref.id) !== ref.month) return false;
      if (expected && !expected.reports.has(ref.id)) return false;
      inGroup.add(ref.id);
      linked.add(ref.id);
    }
    if (inGroup.size > group.total) return false;
    total -= group.total;
    issues -= group.issues;
  }
  return (!detailed || groups.size === seen.size) && linked.size === submitted.size && total === 0 && issues === 0;
}

export function matchesHistory(data: Archive | null, stationId: string, filters: Filters) {
  return (
    data?.stationId === stationId &&
    Array.isArray(data.reports) &&
    (!filters.year || (!filters.month && /^[1-9]\d{3}$/.test(filters.year))) &&
    (!filters.reviewStatus || supportsStages(data.options)) &&
    data.reports.every(
      (row: Archive["reports"][number] | null) =>
        row?.stationId === stationId &&
        (!filters.month || row.month === filters.month) &&
        (!filters.year ||
          (typeof row.month === "string" &&
            /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(row.month) &&
            row.month.startsWith(filters.year))) &&
        (!filters.project || row.project === filters.project) &&
        (!filters.status || row.status === filters.status) &&
        (!filters.reviewStatus ||
          (row.status === "submitted" && isReviewSummary(row.review) && row.review.status === filters.reviewStatus)),
    ) &&
    matchesSubmitted(data, filters)
  );
}

export function changeHistoryFilter(filters: Filters, field: Exclude<keyof Filters, "q">, value: string) {
  const next = { ...filters, [field]: value === "all" ? undefined : value };
  if (field === "categoryId") next.itemId = undefined;
  if (field === "year") delete next.month;
  if (field === "month") delete next.year;
  return next;
}

export function useHistory(scope: string, initial?: HistoryLink) {
  const { station, role } = useStation();
  const [filters, setFilters] = useState<Filters>(initial ? { [initial.field]: initial.id } : {});
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const query = params.toString();
  const resource = useResource<Archive>(role, stationPath(station.id, `checklists/history?${query}`), scope);
  const mismatch = resource.data !== undefined && !matchesHistory(resource.data, station.id, filters);
  const data = mismatch ? undefined : resource.data;
  const error = mismatch ? "填报记录与当前电站或筛选条件不符，请重新查询。" : resource.error;
  function target(reportId: string, categoryId = filters.categoryId): Match {
    const record = data?.reports.find((row) => row.id === reportId);
    return {
      reportId,
      month: record?.month,
      origin: record,
      categoryId,
      itemId: filters.itemId,
      itemIds: record?.matchingItems?.map((item) => item.id),
    };
  }
  return { ...resource, data, error, filters, setFilters, query, target };
}

function historyChoices(options: Archive["options"], filters: Filters, initial?: HistoryLink) {
  const categories: ChoiceOption[] = [["all", "全部类别"]];
  const items: ChoiceOption[] = [["all", "全部检查项"]];
  const categoryNames = new Map<string, string>();
  for (const group of options.categories) {
    const names = group.names.join(" / ");
    categoryNames.set(group.id, names);
    categories.push([group.id, names, `类别编号 ${group.id}`]);
  }
  for (const item of options.items) {
    if (filters.categoryId && !item.categoryIds.includes(filters.categoryId)) continue;
    // 名称和归属是两组独立的历史值。按编号关联类别，具体月份的配对以原表为准。
    const groups = item.categoryIds.map((id) => `历史类别 ${categoryNames.get(id) ?? "未记录名称"} · ${id}`);
    items.push([item.id, item.names.join(" / "), [...groups, `项目编号 ${item.id}`].join("\n")]);
  }
  const selected: ChoiceOption[] = [];
  for (const [field, choices, label] of [
    ["categoryId", categories, "类别"],
    ["itemId", items, "项目"],
  ] as const) {
    const id = filters[field];
    if (!id) continue;
    let choice = choices.find(([key]) => key === id);
    if (!choice) {
      const name = initial?.field === field && initial.id === id ? initial.name : `所选${label}`;
      choice = [id, `${name}（暂无记录）`, `${label}编号 ${id}`];
      choices.push(choice);
    }
    selected.push(choice);
  }
  return { categories, items, selected };
}

function Counts({ values }: { values: Totals }) {
  return (
    <>
      <td className="text-right">
        {values.filled} / {values.total}
      </td>
      <td className="text-right">{values.ok}</td>
      <td className="text-right">{values.issues}</td>
      <td className="text-right">{values.unfilled}</td>
      <td className="text-right">{values.completionRate === null ? "—" : `${values.completionRate}%`}</td>
    </>
  );
}

export function historyExport(stationId: string, query: string, snapshot?: string) {
  const params = new URLSearchParams(query);
  const range = params.get("month") ?? params.get("year");
  if (snapshot) params.set("snapshot", snapshot);
  return {
    path: snapshot ? stationPath(stationId, `checklists/export?${params}`) : "",
    filename: `${stationId}-checklists${range ? `-${range}` : ""}.csv`,
  };
}

function Submitted({
  history,
  open,
  pendingQuery,
}: {
  history: ReturnType<typeof useHistory>;
  open: (match: Match) => void;
  pendingQuery: boolean;
}) {
  const { station } = useStation();
  const summary = history.data?.summary;
  if (!summary) return null;
  const snapshot = history.data?.snapshot;
  const verified = isSnapshot(snapshot);
  const { path, filename } = historyExport(
    station.id,
    history.query,
    verified && !pendingQuery && summary.total > 0 ? snapshot : undefined,
  );
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
        <div className="space-y-1">
          <h2 className="panel-title">
            已提交月报汇总{history.filters.year && ` · ${history.filters.year} 年`}{" "}
            <span className="text-muted-foreground ml-2 text-sm font-normal">{summary.reportCount} 份</span>
          </h2>
          <p className="text-muted-foreground text-sm">
            仅导出匹配的已提交项目{history.filters.reviewStatus && "，不含复核意见"}
          </p>
          {!verified && (
            <p role="status" className="text-muted-foreground text-xs">
              {snapshot === undefined
                ? "当前服务未提供汇总版本，暂不能导出清单。仍可查看记录和导出单张已提交月报。"
                : "汇总版本格式异常，暂不能导出清单，请刷新记录后重试。"}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterTools refreshLabel="刷新填报记录与汇总" refresh={history.reload} />
          <FileButton key={path} path={path} filename={filename} disabled={!path} />
        </div>
      </div>
      {summary.categories.length ? (
        <div className="overflow-x-auto">
          <table data-ledger="" className="data-table">
            <thead>
              <tr>
                <th>填报时类别</th>
                <th className="text-right">已填 / 应填</th>
                <th className="text-right">正常</th>
                <th className="text-right">异常</th>
                <th className="text-right">未填</th>
                <th className="text-right">完成率</th>
                <th className="text-right">查看原表</th>
              </tr>
            </thead>
            <tbody>
              {summary.categories.map((group) => (
                <tr key={`${group.categoryId}-${group.category}`}>
                  <td className="min-w-32 [overflow-wrap:anywhere] whitespace-normal">
                    {group.category}
                    <p className="text-muted-foreground mt-1 text-xs">类别编号 {group.categoryId}</p>
                  </td>
                  <Counts values={group} />
                  <td>
                    <div className="ml-auto flex max-w-72 flex-wrap justify-end">
                      {group.reports.map((report) => (
                        <Button
                          key={report.id}
                          variant="link"
                          size="sm"
                          className="text-(--series-primary)"
                          aria-label={`${group.category} 类别编号 ${group.categoryId} ${report.month} 提交快照`}
                          onClick={() => open(history.target(report.id, group.categoryId))}
                        >
                          {report.month}
                        </Button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
              <tr className="bg-muted/30 font-medium">
                <td>合计</td>
                <Counts values={summary} />
                <td className="text-right">{summary.reportCount} 份</td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>当前筛选范围没有已提交的月报。</Empty>
      )}
    </section>
  );
}

type SearchFields = Pick<Filters, "month" | "year" | "project" | "q">;

export function historySearch(filters: Filters, fields: SearchFields) {
  const next = { ...filters, project: fields.project || undefined, q: fields.q?.trim() || undefined };
  return fields.year
    ? changeHistoryFilter(next, "year", fields.year)
    : changeHistoryFilter(next, "month", fields.month || "all");
}

type Start =
  | { month: string; reason?: string; open?: () => void; withdraw?: { report: Report; button: ReactNode } }
  | { month?: never; reason: string; open?: never; withdraw?: never };

export function HistoryPanel({
  history,
  open,
  initial,
  listFirst,
  yearInput,
  start,
  refresh,
}: {
  history: ReturnType<typeof useHistory>;
  open: (match: Match) => void;
  initial?: HistoryLink;
  listFirst: boolean;
  yearInput?: { value?: string; change: (year?: string) => void };
  start?: Start;
  refresh: () => void;
}) {
  const { filters, setFilters, data } = history;
  const [keyword, setKeyword] = useState("");
  const [period, setPeriod] = useState<Pick<Filters, "project" | "month">>({ project: filters.project });
  const year = yearInput?.value;
  const next = historySearch(filters, { ...(listFirst ? period : filters), year, q: keyword });
  const pendingPeriod = next.project !== filters.project || next.month !== filters.month || year !== filters.year;
  const pendingQuery = pendingPeriod || next.q !== filters.q;
  const panel = useFilterPanel("月检列表", !!history.query, pendingQuery);
  const activeRange = filters.year ? `${filters.year} 年全年` : (filters.month ?? "全部年月");
  const options = data?.options;
  const grid = listFirst && yearInput && options ? "@min-[920px]:grid-cols-[repeat(4,minmax(0,1fr))_8rem]!" : undefined;
  const choices = options && historyChoices(options, filters, initial);
  function pick(field: Exclude<keyof Filters, "q">) {
    return (value: string) => setFilters(changeHistoryFilter(filters, field, value));
  }
  const scoped = !!filters.categoryId || !!filters.itemId || !!filters.q;
  // 年度候选仅含当年有月报的项目部。保留控件当前选值，不带回上一年的其他候选。
  const projects = options?.projects ?? [];
  const projectOptions: ChoiceOption[] = projects.map((name) => [name, name]);
  if (next.project && !projects.includes(next.project)) projectOptions.unshift([next.project, next.project]);
  const months = options?.months ?? [];
  const monthOptions: [string, string][] = months.map((month) => [month, monthLabel(month)]);
  if (filters.month && !months.includes(filters.month)) {
    monthOptions.unshift([filters.month, `${monthLabel(filters.month)}（无匹配）`]);
  }

  return (
    <div className={initial || listFirst ? "order-first space-y-5" : "space-y-5"}>
      <section className="panel overflow-hidden">
        <div id={panel.controls} hidden={!panel.open} className="space-y-3 px-4 py-3.5 @xl:px-5">
          <form
            data-filters=""
            className={grid}
            onSubmit={(event) => {
              event.preventDefault();
              if (pendingQuery) setFilters(next);
              else refresh();
            }}
          >
            {options && (
              <div data-field="" className={grid ? "@min-[510px]:@max-[740px]:col-span-2" : undefined}>
                项目部
                <Choice
                  label="项目部"
                  value={next.project ?? "all"}
                  onChange={
                    listFirst
                      ? (value) => setPeriod({ ...period, project: value === "all" ? undefined : value })
                      : pick("project")
                  }
                  options={[["all", "全部项目部"], ...projectOptions]}
                />
              </div>
            )}
            {listFirst ? (
              <>
                {yearInput && (
                  <div data-field="">
                    筛选方式
                    <Choice
                      label="年月筛选方式"
                      value={year === undefined ? "month" : "year"}
                      options={[
                        ["month", "按月"],
                        ["year", "按年（补充）"],
                      ]}
                      onChange={(mode) => {
                        setPeriod({ project: period.project });
                        yearInput.change(mode === "year" ? "" : undefined);
                      }}
                    />
                  </div>
                )}
                <div data-field="">
                  <label htmlFor={year === undefined ? "checklist-history-month" : "checklist-history-year"}>
                    {year === undefined ? "年月" : "年份"}
                  </label>
                  {yearInput && year !== undefined ? (
                    <Input
                      id="checklist-history-year"
                      type="text"
                      inputMode="numeric"
                      aria-label="记录年份"
                      placeholder="请选择年份"
                      title="请输入四位年份（1000 至 9999）"
                      pattern="[1-9][0-9]{3}"
                      required
                      maxLength={4}
                      className="w-32 tabular-nums"
                      value={year}
                      onChange={(event) => yearInput.change(event.target.value)}
                    />
                  ) : (
                    <>
                      <Input
                        id="checklist-history-month"
                        type="month"
                        aria-label="记录年月"
                        aria-describedby={period.month ? undefined : `${panel.controls}-month-hint`}
                        min="1000-01"
                        max="9999-12"
                        pattern="[1-9][0-9]{3}-(0[1-9]|1[0-2])"
                        placeholder="YYYY-MM"
                        className="w-40 tabular-nums"
                        value={period.month ?? ""}
                        onChange={(event) => setPeriod({ ...period, month: event.target.value })}
                      />
                      {!period.month && (
                        <span id={`${panel.controls}-month-hint`} className="sr-only">
                          请选择年份和月份（YYYY-MM）
                        </span>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <div data-field="">
                记录年月
                <Choice
                  label="记录年月"
                  value={filters.month ?? "all"}
                  onChange={pick("month")}
                  options={[["all", "全部年月"], ...monthOptions]}
                />
              </div>
            )}
            <div data-field="">
              关键字
              <Input
                type="search"
                aria-label="历史项目或类别名称"
                placeholder="当月项目或类别名称"
                className="w-60 max-w-full"
                maxLength={120}
                value={keyword}
                onChange={(event) => {
                  setKeyword(event.target.value);
                  if (!listFirst && !event.target.value) setFilters({ ...filters, q: undefined });
                }}
              />
            </div>
            <div data-actions="">
              <Button type="submit" size="sm">
                搜索
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setKeyword("");
                  setPeriod({});
                  yearInput?.change();
                  setFilters({});
                  if (!history.query) history.reload();
                }}
              >
                重置
              </Button>
            </div>
          </form>
          {pendingQuery && (
            <p role="status" className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
              {pendingPeriod && `当前记录为 ${filters.project ?? "全部项目部"} · ${activeRange}。`}
              {filters.q ? `当前按「${filters.q}」筛选` : "当前未按关键词筛选"}，新输入尚未应用。请先搜索再导出。
            </p>
          )}
          {options && choices && (
            <div data-filters="" className={grid}>
              <div data-field="">
                填报状态
                <Choice
                  label="填报状态"
                  value={filters.status ?? "all"}
                  onChange={pick("status")}
                  options={[
                    ["all", "全部状态"],
                    ["draft", "草稿"],
                    ["withdrawn", "已撤回"],
                    ["submitted", "已提交"],
                  ]}
                />
              </div>
              {supportsStages(options) && (
                <div data-field="">
                  复核阶段
                  <Choice
                    label="复核阶段"
                    value={filters.reviewStatus ?? "all"}
                    onChange={pick("reviewStatus")}
                    options={[["all", "全部复核阶段"], ...stages]}
                  />
                </div>
              )}
              <div data-field="">
                历史检查类别
                <Choice
                  label="历史检查类别"
                  value={filters.categoryId ?? "all"}
                  onChange={pick("categoryId")}
                  options={choices.categories}
                />
              </div>
              <div data-field="">
                历史检查项目
                <Choice
                  label="历史检查项目"
                  value={filters.itemId ?? "all"}
                  onChange={pick("itemId")}
                  options={choices.items}
                />
              </div>
            </div>
          )}
          {options && !supportsStages(options) && (
            <p className="text-muted-foreground text-xs">当前服务不支持按复核阶段筛选。</p>
          )}
        </div>
        {data && (choices?.selected.length || (filters.q && !pendingQuery)) ? (
          <div className="text-muted-foreground space-y-1 px-4 pb-3 text-sm @xl:px-5">
            {choices?.selected.map(([id, name, detail]) => (
              <p key={id} className="[overflow-wrap:anywhere] whitespace-pre-line">
                <span className="text-foreground font-medium">{name}</span> · {detail}
              </p>
            ))}
            {filters.q && !pendingQuery && (
              <p className="text-foreground font-medium wrap-anywhere">当月名称含「{filters.q}」</p>
            )}
          </div>
        ) : null}
        {!data && (
          <>
            <div className="flex px-4 py-3">
              <FilterTools panel={panel} />
            </div>
            <Pending {...history} />
          </>
        )}
        {data && (
          <ReportList
            panel={panel}
            reports={data.reports}
            scoped={scoped}
            emptyDraftStage={(filters.status === "draft" || filters.status === "withdrawn") && !!filters.reviewStatus}
            start={start}
            pending={pendingQuery}
            open={(id, editDraft) => open({ ...history.target(id), editDraft })}
            refresh={refresh}
          />
        )}
      </section>
      {data && filters.status !== "draft" && filters.status !== "withdrawn" && (
        <Submitted history={history} open={open} pendingQuery={pendingQuery} />
      )}
    </div>
  );
}

export function ReportList({
  reports,
  scoped,
  emptyDraftStage,
  start,
  pending,
  open,
  refresh,
  panel,
}: {
  reports: Archive["reports"];
  scoped: boolean;
  emptyDraftStage: boolean;
  start?: Start;
  pending: boolean;
  open: (id: string, editDraft?: boolean) => void;
  refresh: () => void;
  panel?: FilterPanel;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const startHint = start?.month ? `${start.month} · ${start.reason ?? "可新增"}` : start?.reason;
  const drafts = reports.filter((record) => record.status === "draft");
  const single = !pending && selected.length === 1 && drafts.find((record) => record.id === selected[0]);
  const compare = scoped && reports.some((record) => record.matchingItems);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 @xl:px-5">
        {start && (
          <>
            <Button
              size="sm"
              disabled={pending || !start.open}
              onClick={start.open}
              aria-label={start.month ? `新增 ${start.month} 月检` : "新增月检"}
            >
              <Plus /> 新增
            </Button>
            <Button size="sm" variant="outline" disabled={!single} onClick={() => single && open(single.id, true)}>
              <PencilLine /> 修改
            </Button>
            {single && start.withdraw && selectedDraft(reports, selected, start.withdraw.report) ? (
              start.withdraw.button
            ) : (
              <Button size="sm" variant="outline" disabled>
                撤回草稿
              </Button>
            )}
            <span className="text-muted-foreground text-sm" role="status">
              {pending && start.month ? "请先搜索以应用新条件" : startHint}
              {drafts.length > 0 && selected.length > 0 && ` · 已选 ${selected.length} 份草稿`}
              {single && single.month !== start.month && " · 撤回请先按原月搜索"}
            </span>
          </>
        )}
        <h2 className="panel-title">
          填报记录 {reports.length} 份{scoped && " · 仅统计匹配项目"}
        </h2>
        <FilterTools panel={panel} refreshLabel="刷新月检列表" refresh={refresh} />
      </div>
      <div className="overflow-x-auto">
        <table data-ledger="" className="data-table" aria-label="月度检查填报记录">
          <thead>
            <tr>
              {start && (
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="全选当前列表的草稿"
                    className="size-4 accent-(--series-primary)"
                    disabled={!drafts.length || pending}
                    checked={drafts.length > 0 && selected.length === drafts.length}
                    ref={(node) => {
                      if (node) node.indeterminate = selected.length > 0 && selected.length < drafts.length;
                    }}
                    onChange={(event) => setSelected(event.target.checked ? drafts.map((row) => row.id) : [])}
                  />
                </th>
              )}
              <th>项目部</th>
              <th>年月</th>
              <th>填报状态</th>
              {compare && <th>当月检查项目、结果与备注</th>}
              <th className="text-right">已填 / 应填</th>
              <th className="text-right">异常</th>
              <th className="hidden @3xl:table-cell">模板</th>
              <th className="hidden @4xl:table-cell">更新时间</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {!reports.length && (
              <tr>
                <td colSpan={start ? 9 : 8}>
                  <Empty>
                    {emptyDraftStage ? "暂无数据。未提交的记录没有复核阶段，请选择「全部复核阶段」。" : "暂无数据"}
                  </Empty>
                </td>
              </tr>
            )}
            {reports.map((record) => (
              <tr key={record.id}>
                {start && (
                  <td className="text-center">
                    <input
                      type="checkbox"
                      aria-label={`选择 ${record.project} ${record.month} 月检`}
                      className="size-4 accent-(--series-primary)"
                      disabled={pending || record.status !== "draft"}
                      checked={selected.includes(record.id)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked ? [...selected, record.id] : selected.filter((id) => id !== record.id),
                        )
                      }
                    />
                  </td>
                )}
                <td className="max-w-64 [overflow-wrap:anywhere] whitespace-normal">{record.project}</td>
                <td className="font-medium whitespace-nowrap">{record.month}</td>
                <td>
                  <div className="flex flex-wrap items-center gap-2">
                    <Status value={record.status} />
                    {record.status === "withdrawn" && (
                      <span className="text-muted-foreground text-xs">撤前进度 · 原月保留</span>
                    )}
                    <span className="text-muted-foreground text-xs tabular-nums">记录 V{record.version}</span>
                    {record.status === "submitted" && <ReviewStage review={record.review} />}
                  </div>
                </td>
                {compare && (
                  <td>
                    <MatchedItems items={record.matchingItems ?? []} />
                  </td>
                )}
                <td className="text-right">
                  {record.matched.filled} / {record.matched.total}
                </td>
                <td className="text-right">{record.matched.issues}</td>
                <td className="hidden @3xl:table-cell">V{record.templateVersion}</td>
                <td className="text-muted-foreground hidden @4xl:table-cell">{timestamp(record.updatedAt)}</td>
                <td className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-(--series-primary)"
                    aria-label={`${record.month} 填报详情`}
                    onClick={() => open(record.id)}
                  >
                    详情
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
