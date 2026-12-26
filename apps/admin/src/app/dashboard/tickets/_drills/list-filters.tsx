import { Button } from "@/components/ui/button";

import { Empty } from "../../_components/state";
import { SearchBox } from "../../organization/filters";
import { allowed, type Context, type Drill, drillId } from "./records";

export const initialFilters = { query: "", mine: false, returned: false };
type Filters = typeof initialFilters;

export function filterDrills(ctx: Context, rows: Drill[], { query, mine, returned }: Filters) {
  const keyword = query.trim().toLowerCase();
  const byId = drillId.test(keyword);
  return rows.filter((row) => {
    if (returned && row.status !== "returned") return false;
    if (mine && !allowed(ctx, row).length) return false;
    if (!keyword) return true;
    if (byId) return row.id === keyword;
    return [row.title, row.deviceId, ctx.devices.get(row.deviceId)].some((text) =>
      text?.toLowerCase().includes(keyword),
    );
  });
}

type Props = {
  ctx: Context;
  filters: Filters;
  change: (next: Filters) => void;
  matched: number;
  total: number;
};

export function DrillFilters({ ctx, filters, change, matched, total }: Props) {
  const { query, mine, returned } = filters;
  return (
    <>
      <div className="space-y-2 border-b px-4 py-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="panel-title">演练记录</h2>
          <span className="text-muted-foreground text-xs" aria-live="polite">
            匹配 {matched} 条 / 共 {total} 条 · 最近更新在前
          </span>
        </div>
        {total > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox
              label="完整演练号、主题或设备"
              value={query}
              change={(value) => change({ ...filters, query: value })}
            />
            {ctx.role !== "manager" && ctx.actorId !== undefined && (
              <Button
                size="sm"
                variant={mine ? "default" : "outline"}
                aria-pressed={mine}
                onClick={() => change({ ...filters, mine: !mine })}
              >
                我可办理
              </Button>
            )}
            <Button
              size="sm"
              variant={returned ? "default" : "outline"}
              aria-pressed={returned}
              onClick={() => change({ ...filters, returned: !returned })}
            >
              退回待更正
            </Button>
            {(query || mine || returned) && (
              <Button size="sm" variant="ghost" onClick={() => change(initialFilters)}>
                清空筛选
              </Button>
            )}
            <span className="text-muted-foreground text-xs">仅筛选本页清单，不影响回执下载。</span>
          </div>
        )}
      </div>
      {total > 0 && matched === 0 && <Empty>没有匹配的演练，请调整或清空筛选。</Empty>}
    </>
  );
}
