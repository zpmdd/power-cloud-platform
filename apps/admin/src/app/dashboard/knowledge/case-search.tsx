import { useState } from "react";

import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { CaseTable, type KnowledgeCase } from "./case-table";

export type Category = { id: string; deviceType: string; name: string; limitHours: number; enabled: boolean };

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
  const [shared, setShared] = useState("all");
  const [byMonth, setByMonth] = useState(false);
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const query = new URLSearchParams();
  if (deviceType) query.set("deviceType", deviceType);
  if (categoryId) query.set("categoryId", categoryId);
  if (byMonth) query.set("month", month);
  if (keyword) query.set("keyword", keyword);
  if (manage && shared !== "all") query.set("shared", shared);
  const resource = manage ? "knowledge/shares" : "knowledge";
  const path = stationPath(station.id, resource + (query.size ? `?${query}` : ""));
  const result = useResource<KnowledgeCase[]>(role, path);

  function reset() {
    resetDevice();
    setShared("all");
    setByMonth(false);
    setSearch("");
    setKeyword("");
  }

  return (
    <section className="panel overflow-hidden">
      <div className="space-y-3 px-4 py-3.5 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">{manage ? "缺陷共享管理" : "缺陷知识中心"}</h2>
          <span className="text-muted-foreground text-xs">
            {manage ? "仅列出已归档缺陷和独立虚构案例" : "仅显示本站已共享案例"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={categoryId || "all"} onValueChange={(value) => setCategoryId(value === "all" ? "" : value)}>
            <SelectTrigger aria-label="故障类别">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部故障类别</SelectItem>
              {choices.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {!deviceType && `${c.deviceType} · `}
                  {c.name}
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
            <Button type="submit" variant="outline">
              <Search />
              查询
            </Button>
            {(query.size > 0 || search) && (
              <Button type="button" variant="ghost" onClick={reset}>
                重置
              </Button>
            )}
          </form>
        </div>
      </div>
      {!result.data && <Pending {...result} />}
      {result.data && result.data.length > 0 && (
        <CaseTable key={path} rows={result.data} manage={manage} refresh={result.reload} />
      )}
      {result.data?.length === 0 && (
        <Empty>
          {query.size ? "没有符合条件的案例。" : "本站暂无可查看的案例。"}
          {query.size > 0 && (
            <Button size="sm" variant="outline" onClick={reset}>
              清除筛选
            </Button>
          )}
        </Empty>
      )}
    </section>
  );
}
