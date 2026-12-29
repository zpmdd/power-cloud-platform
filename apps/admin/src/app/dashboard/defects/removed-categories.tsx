import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { roles, timestamp } from "@/lib/power";

import { ListTools, useTableRows } from "../organization/list-tools";
import { CategoryHistoryButton } from "./category-dialog";
import type { Category, RemovedCategory } from "./defects";

export function RemovedCategories({
  records,
  keyword,
  setKeyword,
  select,
  reload,
}: {
  records: RemovedCategory[];
  keyword: string;
  setKeyword: (value: string) => void;
  select: (category: Category) => void;
  reload: () => void;
}) {
  const search = keyword.trim().toLowerCase();
  const rows = records.filter((row) =>
    [row.id, row.name, row.deviceType].some((value) => value.toLowerCase().includes(search)),
  );
  const { visible, pager, first } = useTableRows(rows, {});
  function filter(value: string) {
    setKeyword(value);
    first();
  }
  return (
    <section className="panel min-w-0" data-search="category">
      <ListTools
        label="已移出类别"
        summary={`已移出 · ${rows.length} 条 · 只读`}
        filtering={!!keyword}
        reset={() => filter("")}
        refresh={reload}
        onSearch={first}
      >
        <label htmlFor="removed-category-search" className="flex flex-wrap items-center gap-2 text-sm">
          类别编号、名称或设备类型
          <Input
            id="removed-category-search"
            type="search"
            className="w-60 max-w-full"
            value={keyword}
            onChange={(event) => filter(event.target.value)}
          />
        </label>
      </ListTools>
      <p className="text-muted-foreground px-4 pb-3 text-xs">按移出时版本展示，历史工单保留原名称。</p>
      <div className="overflow-x-auto">
        <table className="data-table [&_td]:px-2 [&_th]:px-2" aria-label="已移出缺陷类别">
          <thead>
            <tr>
              <th>设备类型</th>
              <th>类别名称 / 原编号</th>
              <th className="text-right">消缺时限（h）</th>
              <th>决定 / 版本</th>
              <th>移出原因</th>
              <th>操作岗位 / 时间（东八区）</th>
              <th className="text-right">查阅</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id}>
                <td className="min-w-24 wrap-anywhere whitespace-pre-wrap">{row.deviceType}</td>
                <td className="min-w-28 wrap-anywhere whitespace-pre-wrap">
                  {row.name}
                  <span className="text-muted-foreground block text-xs select-all">{row.id}</span>
                </td>
                <td className="text-right">{row.limitHours}</td>
                <td>移出目录 · V{row.version}</td>
                <td className="min-w-24 wrap-anywhere whitespace-pre-wrap">{row.reason}</td>
                <td>
                  {row.role === "system" ? "系统" : roles[row.role].name}
                  <time dateTime={row.at} className="block whitespace-normal tabular-nums">
                    {timestamp(row.at)}
                  </time>
                </td>
                <td className="text-right">
                  <CategoryHistoryButton item={row} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`查看类别 ${row.name} 的工单记录`}
                    onClick={() => select(row)}
                  >
                    查看记录
                  </Button>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="text-muted-foreground text-center">
                  {records.length ? "没有符合条件的移出记录。" : "本次查询未返回已移出的类别。"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pager}
    </section>
  );
}
