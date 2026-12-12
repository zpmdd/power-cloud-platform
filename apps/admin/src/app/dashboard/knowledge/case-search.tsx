import { useId, useState } from "react";

import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import type { KnowledgeCase } from "./case-info";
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
  manage: boolean;
  choices: Category[];
  deviceType: string;
  categoryId: string;
  setCategoryId: (id: string) => void;
  resetDevice: () => void;
};

type FilterOption = { value: string; name: string; label: string };

function categoryOptions(choices: Category[], deviceType: string) {
  const counts = new Map<string, number>();
  const options = choices.map(({ id, deviceType: type, name, enabled }) => {
    const prefix = deviceType ? "" : `${type} · `;
    const label = `${prefix}「${name}」${enabled ? "" : "（停用）"}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { value: id, name, label };
  });
  // 旧目录若有同类别名、同状态的不同记录，用完整编号区分。
  for (const option of options) {
    if (counts.get(option.label) !== 1) option.label += ` · ${option.value}`;
  }
  return options;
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
  const width = field === "故障类别" ? "@lg:max-w-60" : "@lg:max-w-52";
  const selected = value === "all" ? all : (options.find((item) => item.value === value)?.label ?? value);
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger
        aria-label={field}
        title={selected}
        className={`max-w-full min-w-0 *:data-[slot=select-value]:min-w-0 ${width}`}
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
  );
}

export function CaseSearch({ manage, choices, deviceType, categoryId, setCategoryId, resetDevice }: SearchProps) {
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
  const result = useResource<KnowledgeCase[]>(role, reversed || editing ? null : path);
  const legacy = result.data?.some((row) => !Object.hasOwn(row, "discoveredAt"));
  // 在已授权并命中其它条件的结果内切换位置，保留空位置与“全部”的区别。
  const locations = new Set(result.data?.map((row) => row.location || ""));
  if (location !== null) locations.add(location);
  const visible = result.data?.filter((row) => location === null || (row.location || "") === location);
  const filtered = query.size > 0 || location !== null;
  const filters = Object.fromEntries(query);
  if (location !== null) filters.location = location;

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
    <section className="panel overflow-hidden">
      <div className="space-y-3 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">{manage ? "缺陷共享管理" : "缺陷知识中心"}</h2>
          <span className="text-muted-foreground text-xs">
            {manage ? "已归档缺陷和独立虚构案例" : "本站已共享案例"} ·
            恢复用时按记录的发现和恢复时刻计算，流程时限仅对照报缺至归档
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CaseFilter
            field="故障类别"
            value={categoryId || "all"}
            options={categoryOptions(choices, deviceType)}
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
            <Select value={shared} onValueChange={setShared}>
              <SelectTrigger aria-label="共享状态">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="false">未共享</SelectItem>
                <SelectItem value="true">已共享</SelectItem>
              </SelectContent>
            </Select>
          )}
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
          <form
            className="flex min-w-0 grow basis-64 items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (keyword === search.trim()) result.reload();
              setKeyword(search.trim());
            }}
          >
            <Input
              type="search"
              aria-label="搜索案例"
              placeholder="设备、位置、描述或处理结果"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (!event.target.value) setKeyword("");
              }}
            />
            <Button type="submit" variant="outline" disabled={reversed}>
              <Search />
              查询
            </Button>
            {(filtered || search) && (
              <Button type="button" variant="ghost" onClick={reset}>
                重置
              </Button>
            )}
          </form>
        </div>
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
                  aria-describedby={dateId}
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
                  aria-describedby={dateId}
                  className="w-36"
                  min={discoveredFrom}
                  max="9999-12-31"
                  value={discoveredTo}
                  disabled={legacy && !discoveredTo}
                  aria-invalid={reversed}
                  onChange={(event) => setDiscoveredTo(event.target.value)}
                />
              </label>
            </fieldset>
            {reversed ? (
              <span id={dateId} role="alert" className="text-destructive text-xs">
                发现开始日期不能晚于结束日期。
              </span>
            ) : (
              <span id={dateId} className="text-muted-foreground text-xs">
                {legacy
                  ? "当前服务未提供发现时间，可按报缺月查询。"
                  : "发现日期按东八区计算，含起止日，可叠加报缺月。筛选日期时排除发现时间未知的案例。"}
              </span>
            )}
          </div>
        )}
      </div>
      {!reversed && editing && <Empty>关键词已更改，请按回车或点击查询。</Empty>}
      {!reversed && !editing && !result.data && <Pending {...result} />}
      {visible && visible.length > 0 && (
        <CaseTable
          key={JSON.stringify([role, path, location])}
          rows={visible}
          manage={manage}
          filters={manage && filtered && !legacy ? filters : undefined}
          refresh={result.reload}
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
