"use client";

import { useState } from "react";

import Link from "next/link";

import { ArrowUpRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { statusNames, type TaskStatus } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";

const names = { ...statusNames, reported: "待消缺" };
const sections = {
  production: { label: "年度生产任务", caption: "按计划开始日统计", href: "production", link: "管理生产任务" },
  inspections: { label: "年度巡检任务", caption: "按派单日统计", href: "tasks", link: "管理巡检任务" },
  defects: { label: "缺陷记录", caption: "按报缺日统计", href: "defects", link: "管理缺陷" },
};
type Section = keyof typeof sections;
type Item = { id: string; title: string; day: string; status: keyof typeof names; result: string };
type Production = Omit<Item, "day"> & { startDate: string };
type Inspection = Omit<Item, "day"> & { assignedAt: string };
type Defect = {
  id: string;
  deviceName: string;
  description: string;
  status: "reported" | Exclude<TaskStatus, "assigned">;
  reportedAt: string;
  result: string;
};

function Rows({ items, section, year }: { items: Item[]; section: Section; year: string }) {
  const [bucket, setBucket] = useState(0);
  const counts = Array.from(
    { length: 12 },
    (_, i) => items.filter((item) => Number(item.day.slice(5, 7)) === i + 1).length,
  );
  const peak = Math.max(1, ...counts);
  const selected = items
    .filter((item) => !bucket || Number(item.day.slice(5, 7)) === bucket)
    .sort((a, b) => b.day.localeCompare(a.day));
  const archived = selected.filter((item) => item.status === "archived").length;
  return (
    <section className="panel overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 p-4 @xl:px-5">
        <div>
          <h2 className="panel-title">
            {year} 年{bucket ? ` ${bucket} 月` : "全年"} · {selected.length} 条
          </h2>
          <p className="text-muted-foreground mt-1 text-xs">
            {sections[section].caption}，其中 {archived} 条已归档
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
      {selected.length ? (
        <div className="overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>日期</th>
                <th>{section === "defects" ? "设备与缺陷" : "任务"}</th>
                <th>当前状态</th>
                <th>最近填报</th>
              </tr>
            </thead>
            <tbody>
              {selected.map((item) => (
                <tr key={item.id}>
                  <td>{item.day}</td>
                  <td className="min-w-48 [overflow-wrap:anywhere] whitespace-normal">{item.title}</td>
                  <td className={item.status === "archived" ? "text-(--series-secondary)" : "font-medium"}>
                    {names[item.status]}
                  </td>
                  <td className="min-w-44 [overflow-wrap:anywhere] whitespace-pre-wrap">{item.result || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>所选时段暂无记录</Empty>
      )}
    </section>
  );
}

export default function Page() {
  const { station, role, month } = useStation();
  const [section, setSection] = useState<Section>("production");
  const [year, setYear] = useState(month.slice(0, 4));
  const view = sections[section];
  const url = {
    production: `production/tasks?year=${year}`,
    inspections: `inspections?year=${year}`,
    defects: "defects",
  }[section];
  const response = useResource<Production[] | { items: Inspection[] } | Defect[]>(role, stationPath(station.id, url));
  const data = response.data;
  let items: Item[] = [];
  if (data && Array.isArray(data)) {
    items = data.flatMap((item: Production | Defect): Item[] => {
      if ("startDate" in item) return [{ ...item, day: item.startDate }];
      if (!item.reportedAt.startsWith(`${year}-`)) return [];
      return [{ ...item, day: item.reportedAt.slice(0, 10), title: `${item.deviceName} · ${item.description}` }];
    });
  } else if (data) {
    items = data.items.map((item) => ({ ...item, day: item.assignedAt.slice(0, 10) }));
  }
  return (
    <div className="space-y-5">
      <PageHeading title="站内记录" detail={station.name} reload={response.reload}>
        <Button variant="outline" asChild>
          <Link href={`/dashboard/${view.href}`}>
            {view.link}
            <ArrowUpRight />
          </Link>
        </Button>
      </PageHeading>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={section}
          onValueChange={(value) => setSection(value as Section)}
          className="min-w-0 overflow-x-auto"
        >
          <TabsList aria-label="站内记录类型">
            {(Object.keys(sections) as Section[]).map((k) => (
              <TabsTrigger key={k} value={k}>
                {sections[k].label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2 text-sm">
          <Button
            size="sm"
            variant="outline"
            disabled={year === "1000"}
            onClick={() => setYear(String(Number(year) - 1))}
          >
            上一年
          </Button>
          <span className="font-medium tabular-nums">{year} 年</span>
          <Button
            size="sm"
            variant="outline"
            disabled={year === "9999"}
            onClick={() => setYear(String(Number(year) + 1))}
          >
            下一年
          </Button>
        </div>
      </div>
      {data ? <Rows key={section + year} items={items} section={section} year={year} /> : <Pending {...response} />}
    </div>
  );
}
