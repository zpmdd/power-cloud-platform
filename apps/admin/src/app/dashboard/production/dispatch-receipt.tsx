import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { statusNames } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { type ProductionTask, taskPath } from "./production";

export function DispatchReceipt({ tasks, done }: { tasks: ProductionTask[]; done: () => void }) {
  const { station, role } = useStation();
  // 重试返回的是派发时的原回执，按完整编号一次核对本站工单的当前状态。
  const current = useResource<ProductionTask[]>(role, taskPath(station.id));
  const rows = Array.isArray(current.data) ? current.data : undefined;
  const byId = new Map(rows?.filter((row) => row && row.stationId === station.id).map((row) => [row.id, row]));
  return (
    <Dialog open onOpenChange={(open) => !open && done()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>已下达 {tasks.length} 条生产任务</DialogTitle>
          <DialogDescription>{station.name} · 核对本次下达的工单编号及当前进度</DialogDescription>
        </DialogHeader>
        {!rows && (
          <Pending
            error={current.data === undefined ? current.error : "本站工单列表格式异常，请重试核对。"}
            reload={current.reload}
          />
        )}
        <ol className="min-w-0 divide-y border-y">
          {tasks.map((task, index) => {
            const row = byId.get(task.id);
            return (
              <li key={task.id} className="space-y-1 py-3 [overflow-wrap:anywhere]">
                <p className="font-medium">
                  {index + 1}. {task.title}
                </p>
                <p className="text-muted-foreground text-xs">工单编号　{task.id}</p>
                {row && row.planId === task.planId && Object.hasOwn(statusNames, row.status) ? (
                  <p className="tabular-nums">
                    {statusNames[row.status]} · {row.startDate} 至 {row.endDate}
                  </p>
                ) : (
                  rows && <p className="text-destructive text-xs">未能核对本站工单，请刷新列表，勿重复下达。</p>
                )}
              </li>
            );
          })}
        </ol>
        <DialogFooter>
          {rows && (
            <Button variant="outline" onClick={current.reload}>
              刷新工单
            </Button>
          )}
          <Button onClick={done}>查看任务执行</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
