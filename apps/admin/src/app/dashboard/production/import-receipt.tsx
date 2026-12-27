import { X } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice } from "../_components/scope";
import { ReceiptLine, useReceiptProgress } from "./dispatch-receipt";
import type { ProductionTask } from "./production";

type Props = {
  originals: ProductionTask[];
  tasks: ProductionTask[];
  locate: (task: ProductionTask) => void;
  dismiss: () => void;
  refresh: () => void;
};

export function ImportReceipt({ originals, tasks, locate, dismiss, refresh }: Props) {
  // 页内保存会直接更新概览。只有本批工单变化时才重新核对原号。
  const versions = new Map(tasks.map((task) => [task.id, task.version]));
  const { rows, pending } = useReceiptProgress(
    originals,
    JSON.stringify(originals.map((task) => versions.get(task.id))),
  );
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    pending,
    "仍有工单未获取到当前记录。关闭会清除本次导入回执，请先记下工单编号或返回刷新核对。",
  );
  useScopeChangeNotice(pending ? "请先刷新核对或关闭本次导入回执。" : undefined, { navigation: true });
  return (
    <div className="panel flex items-start gap-3 p-4 text-sm">
      <details open className="min-w-0 flex-1">
        <summary className="cursor-pointer font-medium">最近一次 CSV 直接下达回执 · {originals.length} 张工单</summary>
        <ol className="mt-2 max-h-52 divide-y overflow-y-auto border-t">
          {originals.map((original, index) => {
            const task = rows?.[index].task;
            return (
              <li key={original.id} className="flex flex-wrap items-center gap-2 py-2 pr-1">
                <span className="text-muted-foreground text-xs tabular-nums">第 {index + 1} 条</span>
                <div className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                  <p>{original.title}</p>
                  <ReceiptLine original={original} progress={rows?.[index]} />
                </div>
                {task ? (
                  <Button size="sm" variant="outline" aria-label={`定位工单 ${task.id}`} onClick={() => locate(task)}>
                    定位工单
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={!rows} onClick={refresh}>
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
