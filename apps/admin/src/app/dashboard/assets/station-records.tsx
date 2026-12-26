import { useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { RecordSheet } from "../records/record-sheet";
import { annualRows, names, type Section, type Source, sections } from "../records/records";
import { recordsPath } from "./assets-view";

export function StationRecords({ section }: { section: Section }) {
  const { station, month, role } = useStation();
  const [year, setYear] = useState(month.slice(0, 4));
  const menu = useMenuApplication();
  const view = sections[section];
  const visible = !menu?.status?.checking && menu?.available.some((item) => item.id === "records");
  // 原单抽屉内有业务跳转，目标菜单不可见时仅显示本站记录。
  const canOpen = menu?.available.some(
    (item) => item.url === view.href || (section === "production" && item.id === "production/tasks"),
  );
  const resource = useResource<Source>(role, visible ? stationPath(station.id, recordsPath(section, year)) : null);
  if (!visible) return <Empty>{menu?.status?.checking ? "正在核对本站菜单…" : "当前菜单未提供站内记录。"}</Empty>;
  const rows = resource.data && annualRows(resource.data, station.id, section, year);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 text-sm">
        <h2 className="panel-title mr-auto">
          {station.name} · {view.label}
        </h2>
        <Button
          size="sm"
          variant="outline"
          disabled={year === "1000"}
          onClick={() => setYear(String(Number(year) - 1))}
        >
          上一年
        </Button>
        <span className="tabular-nums">{year} 年</span>
        <Button
          size="sm"
          variant="outline"
          disabled={year === "9999"}
          onClick={() => setYear(String(Number(year) + 1))}
        >
          下一年
        </Button>
        <Button size="icon-sm" variant="outline" aria-label="刷新本站记录" onClick={resource.reload}>
          <RefreshCw />
        </Button>
        <p className="text-muted-foreground w-full text-xs">
          全站 · 按{view.date}归年 · 东八区 · 虚构记录{rows && ` · 共 ${rows.length} 条`}
        </p>
      </div>
      {!resource.data && <Pending {...resource} />}
      {resource.data && !rows && (
        <Pending error="记录与当前站点或业务类型不符，请重新加载。" reload={resource.reload} />
      )}
      {rows?.length === 0 && (
        <Empty>
          本站 {year} 年暂无{view.label}
        </Empty>
      )}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table @max-xl:[&_td]:px-2 @max-xl:[&_th]:px-2" aria-label={view.label}>
            <thead>
              <tr>
                <th>{section === "defects" ? "设备与缺陷" : "任务"} / 编号</th>
                <th className="hidden @xl:table-cell">{view.date}</th>
                <th>状态</th>
                {canOpen && <th className="text-right">操作</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id}>
                  <td className="min-w-28 [overflow-wrap:anywhere] whitespace-normal">
                    <p className="font-medium">{item.title}</p>
                    <p className="text-muted-foreground text-xs select-all">#{item.id}</p>
                    <p className="text-muted-foreground text-xs @xl:hidden">
                      {view.date} {item.day}
                    </p>
                  </td>
                  <td className="hidden @xl:table-cell">
                    <time dateTime={item.day}>{item.day}</time>
                  </td>
                  <td>{Object.hasOwn(names, item.status) ? names[item.status] : "状态不明"}</td>
                  {canOpen && (
                    <td className="text-right">
                      <RecordSheet item={item} section={section} reload={resource.reload} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
