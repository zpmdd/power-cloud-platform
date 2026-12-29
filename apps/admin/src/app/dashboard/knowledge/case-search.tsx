import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { DateInfo, dateRules } from "../defects/query-controls";
import type { KnowledgeCase } from "./case-info";
import { matchesCase } from "./case-source";
import { CaseTable } from "./case-table";

export type Category = {
  id: string;
  deviceType: string;
  name: string;
  limitHours: number | null;
  enabled: boolean;
  version?: number;
};

type SearchProps = {
  ready: boolean;
  manage: boolean;
  unfiltered: Pick<ReturnType<typeof useResource<KnowledgeCase[]>>, "data" | "error" | "reload">;
  options: FilterOption[];
  deviceType: string;
  categoryId: string;
  setCategoryId: (id: string) => void;
  resetDevice: () => void;
};

type FilterOption = { value: string; name: string; label: string };

export function caseOptions(
  choices: Category[],
  rows: KnowledgeCase[],
  stationId: string,
  manage: boolean,
  deviceType: string,
) {
  const types = new Set<string>();
  const options = new Map<string, FilterOption>();
  const counts = new Map<string, number>();
  function add(type: string, id: string | null | undefined, name: string, suffix: string) {
    if (type) types.add(type);
    if (!id?.trim() || options.has(id) || (deviceType && type !== deviceType)) return;
    const prefix = deviceType ? "" : `${type} · `;
    const label = `${prefix}「${name || id}」${suffix}`;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    options.set(id, { value: id, name, label });
  }
  for (const item of choices) add(item.deviceType, item.id, item.name, item.enabled ? "" : "（停用）");
  // 仅补本页签可见案例的原号。历史名称不代表当前启停或时限。
  for (const row of rows) {
    if (!matchesCase(row, stationId, row.id, manage)) continue;
    add(row.deviceType, row.categoryId, row.categoryName, "（历史案例）");
  }
  // 同名的现行类别和历史类别都显示完整编号。
  for (const option of options.values()) {
    if (counts.get(option.name) !== 1) option.label += ` · ${option.value}`;
  }
  return { types: [...types], options: [...options.values()] };
}

function CaseFilter({
  field,
  value,
  options,
  change,
}: {
  field: "故障类别" | "站内位置";
  value: string;
  options: FilterOption[];
  change: (value: string) => void;
}) {
  const all = `全部${field}`;
  const selected = value === "all" ? all : (options.find((item) => item.value === value)?.label ?? value);
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
      <span className="text-muted-foreground font-medium">{field}</span>
      <Select value={value} onValueChange={change}>
        <SelectTrigger
          aria-label={field}
          title={selected}
          className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue>
            <span className="truncate whitespace-pre">{selected}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
          <SelectItem value="all" title={all}>
            {all}
          </SelectItem>
          {options.map((item) => (
            <SelectItem
              key={item.value}
              value={item.value}
              textValue={item.name || item.label}
              title={item.label}
              className="wrap-anywhere whitespace-pre-wrap"
            >
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function LibraryKeywordStatus({ search, keyword }: { search: string; keyword: string }) {
  if (search.trim() === keyword) return null;
  return (
    <p role="status" className="text-muted-foreground text-sm wrap-anywhere">
      新关键词待查询 ·
      {keyword ? (
        <>
          当前「<bdi className="text-foreground font-medium whitespace-pre-wrap">{keyword}</bdi>」
        </>
      ) : (
        "当前不限关键词"
      )}
    </p>
  );
}

export function CaseSearch({
  ready,
  manage,
  unfiltered,
  options,
  deviceType,
  categoryId,
  setCategoryId,
  resetDevice,
}: SearchProps) {
  const { station, role, month } = useStation();
  const dateId = useId();
  const [shared, setShared] = useState("all");
  const [byMonth, setByMonth] = useState(false);
  const [discoveredFrom, setDiscoveredFrom] = useState("");
  const [discoveredTo, setDiscoveredTo] = useState("");
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [location, setLocation] = useState<string | null>(null);
  const query = new URLSearchParams();
  if (deviceType) query.set("deviceType", deviceType);
  if (categoryId) query.set("categoryId", categoryId);
  if (byMonth) query.set("month", month);
  if (keyword) query.set("keyword", keyword);
  if (manage && shared !== "all") query.set("shared", shared);
  if (manage && discoveredFrom) query.set("discoveredFrom", discoveredFrom);
  if (manage && discoveredTo) query.set("discoveredTo", discoveredTo);
  const reversed = Boolean(discoveredFrom && discoveredTo && discoveredFrom > discoveredTo);
  const editing = manage && search.trim() !== keyword;
  const resource = manage ? "knowledge/shares" : "knowledge";
  const path = stationPath(station.id, resource + (query.size ? `?${query}` : ""));
  // 无服务筛选时，候选与表格共用同一次读取。筛选结果不反向缩小候选。
  const subset = useResource<KnowledgeCase[]>(role, ready && query.size && !reversed && !editing ? path : null);
  if (!ready) return null;
  const result = query.size || reversed || editing ? subset : unfiltered;
  const legacy = result.data?.some((row) => !Object.hasOwn(row, "discoveredAt"));
  // 在已授权并命中其它条件的结果内切换位置，保留空位置与“全部”的区别。
  const locations = new Set(result.data?.map((row) => row.location || ""));
  if (location !== null) locations.add(location);
  const visible = result.data?.filter((row) => location === null || (row.location || "") === location);
  const filtered = query.size > 0 || location !== null;
  const filters = Object.fromEntries(query);
  if (location !== null) filters.location = location;

  function refresh() {
    if (query.size) subset.reload();
    unfiltered.reload();
  }

  function reset() {
    resetDevice();
    setShared("all");
    setByMonth(false);
    setDiscoveredFrom("");
    setDiscoveredTo("");
    setSearch("");
    setKeyword("");
    setLocation(null);
  }

  return (
    <section className="panel min-w-0" data-order-filters="">
      <div className="space-y-3 px-4 py-3.5 @xl:px-5">
        <h2 className="panel-title">{manage ? "已归档缺陷与独立案例" : "本站已共享案例"}</h2>
        <div className="grid min-w-0 gap-3 @[560px]:grid-cols-2 @[900px]:grid-cols-3">
          <CaseFilter
            field="故障类别"
            value={categoryId || "all"}
            options={options}
            change={(value) => setCategoryId(value === "all" ? "" : value)}
          />
          <CaseFilter
            field="站内位置"
            value={location === null ? "all" : `site:${location}`}
            options={[...locations].map((name) => ({
              value: `site:${name}`,
              name,
              label: name ? `「${name}」` : "未登记位置",
            }))}
            change={(value) => setLocation(value === "all" ? null : value.slice("site:".length))}
          />
          {manage && (
            <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
              <span className="text-muted-foreground font-medium">共享状态</span>
              <Select value={shared} onValueChange={setShared}>
                <SelectTrigger aria-label="共享状态" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">全部状态</SelectItem>
                  <SelectItem value="false">未共享</SelectItem>
                  <SelectItem value="true">已共享</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[0.8125rem]">
              <input
                type="checkbox"
                className="size-3.5 accent-(--series-primary)"
                checked={byMonth}
                onChange={(event) => setByMonth(event.target.checked)}
              />
              按报缺月
            </label>
            {byMonth && <MonthSelect />}
          </div>
          <form
            className="col-span-full flex min-w-0 flex-wrap items-center gap-2 @[900px]:col-span-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (keyword === search.trim()) result.reload();
              setKeyword(search.trim());
            }}
          >
            <Input
              type="search"
              className="min-w-0 flex-1 basis-48"
              aria-label="搜索案例"
              placeholder="设备、位置、描述或结果"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (!event.target.value) setKeyword("");
              }}
            />
            <div className="flex items-center gap-2">
              <Button type="submit" disabled={reversed}>
                查询
              </Button>
              <Button type="button" variant="outline" onClick={reset} disabled={!filtered && !search}>
                重置
              </Button>
            </div>
          </form>
        </div>
        {!manage && <LibraryKeywordStatus search={search} keyword={keyword} />}
        {manage && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <fieldset className="flex min-w-0 flex-wrap items-center gap-2 text-[0.8125rem]">
              <legend className="sr-only">发现日期区间（东八区）</legend>
              <label className="flex items-center gap-2" htmlFor={`${dateId}-from`}>
                发现日期
                <Input
                  id={`${dateId}-from`}
                  type="date"
                  aria-label="发现开始日期"
                  aria-description={dateRules.发现}
                  aria-describedby={reversed || legacy ? dateId : undefined}
                  className="w-36"
                  value={discoveredFrom}
                  max={discoveredTo || "9999-12-31"}
                  disabled={legacy && !discoveredFrom}
                  aria-invalid={reversed}
                  onChange={(event) => setDiscoveredFrom(event.target.value)}
                />
              </label>
              <label className="flex items-center gap-2" htmlFor={`${dateId}-to`}>
                至
                <Input
                  id={`${dateId}-to`}
                  type="date"
                  aria-label="发现结束日期"
                  aria-description={dateRules.发现}
                  aria-describedby={reversed || legacy ? dateId : undefined}
                  className="w-36"
                  min={discoveredFrom}
                  max="9999-12-31"
                  value={discoveredTo}
                  disabled={legacy && !discoveredTo}
                  aria-invalid={reversed}
                  onChange={(event) => setDiscoveredTo(event.target.value)}
                />
              </label>
              {!legacy && <DateInfo kind="发现" />}
            </fieldset>
            {reversed && (
              <span id={dateId} role="alert" className="text-destructive text-sm">
                发现开始日期不能晚于结束日期。
              </span>
            )}
            {!reversed && legacy && (
              <span id={dateId} className="text-muted-foreground text-sm">
                当前服务不支持按发现日期筛选。
              </span>
            )}
          </div>
        )}
      </div>
      {!reversed && editing && (
        <p role="status" className="px-4 pb-3 text-sm">
          新关键词待查询
        </p>
      )}
      {query.size > 0 && unfiltered.error && (
        <Pending error={`历史候选未载入：${unfiltered.error}`} reload={unfiltered.reload} />
      )}
      {!reversed && !editing && !result.data && <Pending {...result} />}
      {visible && visible.length > 0 && (
        <CaseTable
          key={JSON.stringify([role, path, location])}
          rows={visible}
          manage={manage}
          filters={manage && filtered && !legacy ? filters : undefined}
          refresh={refresh}
        />
      )}
      {visible?.length === 0 && (
        <Empty>
          {filtered ? "没有符合条件的案例。" : "本站暂无可查看的案例。"}
          {filtered && (
            <Button size="sm" variant="outline" onClick={reset}>
              清除筛选
            </Button>
          )}
        </Empty>
      )}
    </section>
  );
}
