import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { InspectionReading } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { InspectionTimeline } from "../../inspections/history";
import { verifiedWithdrawal } from "./task-history";

type Retained = { stationId: string; items: InspectionReading[]; unverified: InspectionReading[] };

// 留存独立读取，查原号时不替换有效任务、勾选和编辑中的原稿。
export function Withdrawals({ missing }: { missing?: string }) {
  const { station, role } = useStation();
  const [open, setOpen] = useState(!!missing);
  const [query, setQuery] = useState(missing ?? "");
  const result = useResource<Retained>(role, open ? stationPath(station.id, "tasks/withdrawals") : null);
  const { data } = result;
  const rows =
    data && data.stationId === station.id && Array.isArray(data.items) && Array.isArray(data.unverified)
      ? [...data.items, ...data.unverified]
      : undefined;
  const id = query.trim();
  const found =
    rows?.every((row) => row && row.stationId === station.id && row.id) &&
    new Set(rows.map((row) => row.id)).size === rows.length
      ? rows.filter((row) => !id || row.id === id)
      : undefined;
  const pending = new Set(found && data?.unverified);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="panel space-y-3 p-3 text-sm"
    >
      <summary className="cursor-pointer font-medium">撤派留存与待核 · 本站全部年度 · 只读</summary>
      {missing && <p role="status">原号 {missing} 不在有效清单，需按原号核对去向。</p>}
      <div className="flex gap-2">
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="完整任务单号"
          aria-label="按完整单号查询本站撤派留存"
        />
        <Button size="sm" variant="outline" onClick={result.reload}>
          刷新留存
        </Button>
      </div>
      {!data && <Pending {...result} />}
      {data && !found && <Pending error="本站原号资料不完整，请重新核对。" reload={result.reload} />}
      {found?.map((task) => {
        const verified = !pending.has(task) && verifiedWithdrawal(task);
        return (
          <details key={task.id} className="space-y-2 rounded-md border p-3 [overflow-wrap:anywhere]">
            <summary className="cursor-pointer">
              {task.id} · {task.title} · {verified ? `已撤派 · V${task.version}` : "撤派资料待核"}
            </summary>
            {verified ? <InspectionTimeline task={task} /> : <p>原件或履历尚未核清，仅保留原号供核对。</p>}
          </details>
        );
      })}
      {found?.length === 0 && <p>未查到对应留存或待核记录。请核对原号和有效清单。</p>}
    </details>
  );
}
