import { useId } from "react";

import { Button } from "@/components/ui/button";

import type { ManualRow } from "./register-manual";
import type { DeviceRow } from "./register-rows";

export function RegisterMoreActions({
  dialog,
  one,
  count,
  pending,
  view,
  history,
}: {
  dialog?: boolean;
  one?: Pick<DeviceRow | ManualRow, "id" | "name" | "source">;
  count: number;
  pending: boolean;
  view: (id: string) => void;
  history?: () => void;
}) {
  const selectionHint = useId();
  const historyHint = useId();
  const row = !pending && count === 1 ? one : undefined;
  let hint = "请在本页勾选一行查看详情。";
  if (pending) hint = "请先搜索或重置筛选条件，再勾选一行。";
  else if (row) hint = `${row.source === "manual" ? "手工台账" : "已接入设备"} · ${row.name} · ${row.id}`;
  else if (count > 1) hint = `本页已勾选 ${count} 行，请只保留一行。`;
  return (
    <>
      <div>
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-start"
          disabled={!row}
          aria-haspopup={dialog ? "dialog" : undefined}
          aria-describedby={selectionHint}
          onClick={() => row && view(row.id)}
        >
          查看所选详情
        </Button>
        <p
          id={selectionHint}
          role="status"
          className="text-muted-foreground px-2 wrap-anywhere text-(length:--work-note)"
        >
          {hint}
        </p>
      </div>
      <div className="border-t pt-1">
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-start"
          disabled={!history}
          aria-describedby={historyHint}
          aria-haspopup="dialog"
          onClick={history}
        >
          查看本站导入记录
        </Button>
        <p id={historyHint} className="text-muted-foreground px-2 text-(length:--work-note)">
          {history ? "仅含本站已接入设备，不受勾选和筛选影响。" : "本站已接入设备的台账资料暂不可用。"}
        </p>
      </div>
    </>
  );
}
