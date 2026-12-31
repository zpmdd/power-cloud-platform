import { useMemo } from "react";

import { Info } from "lucide-react";

import type { InspectionItem } from "@/lib/power";

import { RowInfo } from "../../organization/list-tools";
import { objectLabel } from "../../standards/shared";
import { completionItems, completionText } from "./inspection-record";

export function ObjectCompletion({
  items,
  values,
  disabled,
  change,
}: {
  items: InspectionItem[];
  values: ReadonlyMap<string, boolean>;
  disabled?: boolean;
  change?: (itemId: string, value: boolean | undefined) => void;
}) {
  const objects = useMemo(() => completionItems(items), [items]);
  if (!objects.length) return null;
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-1">
        <h4 className="font-medium">子对象完成状态{change && "（选填）"}</h4>
        {change && (
          <RowInfo label="子对象登记规则" icon={<Info aria-hidden />}>
            退回后不沿用上次登记，可重新选择。登记不替代巡检项目填报或审核。
          </RowInfo>
        )}
      </div>
      <ul className="divide-y rounded-lg border px-3">
        {objects.map((item) => {
          const label = objectLabel(item.inspectionObject);
          const standard = `${item.standardName} · V${item.standardVersion} · ${item.standardId}`;
          const value = values.get(item.id);
          return (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 flex-1 basis-36 wrap-anywhere">
                {label}
                <p className="text-muted-foreground text-sm">{standard}</p>
              </div>
              {change ? (
                <select
                  className="bg-background h-9 max-w-full shrink-0 rounded-md border px-2 text-sm"
                  aria-label={`${standard} · ${label} 完成状态`}
                  value={value === undefined ? "" : String(value)}
                  disabled={disabled}
                  onChange={(event) => {
                    const option = event.currentTarget.value;
                    change(item.id, option === "" ? undefined : option === "true");
                  }}
                >
                  <option value="">未登记</option>
                  <option value="true">已完成</option>
                  <option value="false">未完成</option>
                </select>
              ) : (
                <span>{completionText(value)}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
