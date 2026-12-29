import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { devicePageSize } from "./asset-device-page";
import type { OpenDevice } from "./assets";

export function linkedDevicePage(ids: string[], query: string, page: number) {
  const term = query.trim().toLowerCase();
  const matches = term ? ids.filter((id) => id.toLowerCase().includes(term)) : ids;
  const pages = Math.ceil(matches.length / devicePageSize);
  const current = Math.max(1, Math.min(page, pages));
  const start = (current - 1) * devicePageSize;
  return { current, pages, start, total: matches.length, rows: matches.slice(start, start + devicePageSize) };
}

export function ModelLinkedDevices({ ids, open }: { ids: string[]; open: OpenDevice }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const { current, pages, start, total, rows } = linkedDevicePage(ids, query, page);
  return (
    <>
      {ids.length > devicePageSize && (
        <div className="space-y-2">
          <Input
            type="search"
            aria-label="搜索全站关联设备编号"
            aria-keyshortcuts={total === 1 ? "Enter" : undefined}
            placeholder="输入设备编号"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229 && total === 1) {
                event.preventDefault();
                open(rows[0]);
              }
            }}
          />
          <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-(length:--work-note) tabular-nums">
            <span role="status">
              {total === 0 && "没有匹配的设备"}
              {total === 1 && "匹配 1 台"}
              {total > 1 && `第 ${start + 1}–${start + rows.length} 台，共 ${total} 台`}
            </span>
            {pages > 1 && (
              <select
                aria-label="全站关联设备页码"
                className="border-input bg-background text-foreground h-7 max-w-full rounded-md border px-1.5"
                value={current}
                onChange={(event) => setPage(Number(event.currentTarget.value))}
              >
                {Array.from({ length: pages }, (_, i) => i + 1).map((number) => (
                  <option key={number} value={number}>
                    {number} / {pages} 页
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {rows.map((id) => (
          <Button
            type="button"
            variant="outline"
            key={id}
            className="h-auto max-w-full py-1.5 wrap-anywhere whitespace-normal"
            onClick={() => open(id)}
          >
            {id} · 查看台账
          </Button>
        ))}
      </div>
    </>
  );
}
