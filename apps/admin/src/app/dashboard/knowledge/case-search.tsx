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
            {manage ? "已归档缺陷和独立虚构案例" : "本站已共享案例"} · 消缺耗时按报缺至归档计算，对照当前类别时限
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={categoryId || "all"} onValueChange={(value) => setCategoryId(value === "all" ? "" : value)}>
            <SelectTrigger className="max-w-full @lg:max-w-60" aria-label="故障类别">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部故障类别</SelectItem>
              {choices.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {!deviceType && `${c.deviceType} · `}
                  {c.name}
                  {!c.enabled && "（停用）"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={location === null ? "all" : `site:${location}`}
            onValueChange={(value) => setLocation(value === "all" ? null : value.slice("site:".length))}
          >
            <SelectTrigger className="max-w-full @lg:max-w-52" aria-label="站内位置">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部站内位置</SelectItem>
              {[...locations].map((name) => (
                <SelectItem key={name} value={`site:${name}`}>
                  <span className="block max-w-64 truncate">{name || "未登记位置"}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
