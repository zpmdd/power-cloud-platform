import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { statusNames } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice } from "../_components/scope";
import { type ProductionTask, taskLabel } from "./production";

type Props = {
  ids: string[];
  tasks: ProductionTask[];
  locate: (task: ProductionTask) => void;
  dismiss: () => void;
  refresh: () => void;
};

export function ImportReceipt({ ids, tasks, locate, dismiss, refresh }: Props) {
  // A replay can return the original receipt after work has progressed.
  const current = new Map(tasks.map((task) => [task.id, task]));
  const missing = ids.some((id) => !current.has(id));
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    missing,
    "仍有工单未获取到当前记录。关闭会清除本次导入回执，请先记下工单编号或返回刷新核对。",
  );
  useScopeChangeNotice(missing ? "请先刷新核对或关闭本次导入回执。" : undefined, { navigation: true });
  return (
    <div className="panel flex items-start gap-3 p-4 text-sm">
      <details open className="min-w-0 flex-1">
        <summary className="cursor-pointer font-medium">最近一次 CSV 直接下达 · {ids.length} 张工单</summary>
        <ol className="mt-2 max-h-52 divide-y overflow-y-auto border-t">
          {ids.map((id, index) => {
            const task = current.get(id);
            return (
              <li key={id} className="flex flex-wrap items-center gap-2 py-2 pr-1">
                <span className="text-muted-foreground text-xs tabular-nums">第 {index + 1} 条</span>
                <div className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                  {task && (
                    <p>
                      {task.title} · {statusNames[task.status]}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs" title={id}>
                    {task ? taskLabel(task) : `工单 ${id} · 未获取到当前记录`}
                  </p>
                </div>
                {task ? (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`定位${taskLabel(task)}`}
                    onClick={() => locate(task)}
                  >
                    定位工单
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={refresh}>
                    刷新
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      </details>
      <Button size="icon" variant="ghost" aria-label="关闭本次导入回执" onClick={() => confirmDiscard(dismiss)}>
        <X />
      </Button>
      {discardDialog}
    </div>
  );
}
