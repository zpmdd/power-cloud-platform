import { useState } from "react";

import { History, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { type ManualRow, manualTextFields, matchesManual, validManual } from "./register-manual";

function ManualValues({ row }: { row: ManualRow }) {
  return (
    <dl className="space-y-2 text-[0.8125rem]">
      {[
        ...manualTextFields.map(([key, label]) => [label, row[key]]),
        ["数量", row.quantity ? `${row.quantity} 台` : ""],
        ["运行状态", row.runState],
      ].map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground shrink-0">{label}</dt>
          <dd className="text-right wrap-anywhere">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ManualDetails({ row, edit, reload }: { row: ManualRow; edit: () => void; reload: () => void }) {
  const { station, role } = useStation();
  const [open, setOpen] = useState(false);
  const history = useResource<ManualRow[]>(
    role,
    open ? stationPath(station.id, `assets/register/manual/${row.id}/history`) : null,
  );
  const entries = history.data;
  const stale =
    entries &&
    (!Array.isArray(entries) ||
      entries.length !== row.version ||
      entries.some(
        (entry, i) => !validManual(entry, station.id) || entry.id !== row.id || entry.version !== row.version - i,
      ) ||
      !matchesManual(entries[0], row));
  return (
    <section className="panel space-y-4 p-4 text-sm" aria-label="手工档案详情">
      <div className="space-y-1 wrap-anywhere">
        <h2 className="panel-title">手工台账 · V{row.version}</h2>
        <p>
          {station.name} · {row.id}
        </p>
        <p className="text-muted-foreground text-xs">
          {timestamp(row.at)} · {roles[row.role].name}
        </p>
        <p className="text-muted-foreground text-xs">仅本站台账可见。未接入采集，运行状态为手工登记。</p>
      </div>
      <ManualValues row={row} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
          <History />
          {open ? "收起修订记录" : "修订记录"}
        </Button>
        {role === "operator" && (
          <Button size="sm" variant="outline" disabled={!!stale} onClick={edit}>
            <PencilLine />
            修改
          </Button>
        )}
      </div>
      {open && !entries && <Pending {...history} />}
      {open && stale && <Pending error="修订记录与当前档案不一致，请刷新台账。" reload={reload} />}
      {open && entries && !stale && (
        <ol className="divide-y">
          {entries.map((entry) => (
            <li key={entry.version} className="space-y-2 py-3">
              <p className="text-xs font-medium">
                V{entry.version} · {timestamp(entry.at)} · {roles[entry.role].name} ·{" "}
                {entry.version === 1 ? "新增" : "修订"}
              </p>
              <ManualValues row={entry} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
