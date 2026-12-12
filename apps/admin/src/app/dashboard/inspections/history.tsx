import { History, RefreshCw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { number, roles, statusNames, type Task, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { type Inspection, statusColor } from "./inspection";

const actions = { assign: "派单", submit: "提交结果", return: "退回补充", archive: "审核归档" };

function Timeline({ task }: { task: Task & Inspection }) {
  return (
    <div className="space-y-5">
      <div className="bg-muted/60 space-y-2 rounded-lg p-3 text-[0.8125rem]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span aria-hidden className={`size-2 rounded-full ${statusColor[task.status]}`} />
            {statusNames[task.status]}
          </span>
          <span>V{task.version}</span>
          <span>提交 {number(task.submitCount)} 次</span>
          <span>退回 {number(task.returnCount)} 次</span>
        </div>
        <div className="space-y-1 border-t pt-2">
          <h3 className="text-muted-foreground text-xs">最近一次填报结果</h3>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{task.result || "尚未提交"}</p>
        </div>
      </div>
      <h3 className="flex items-center justify-between gap-2 font-medium">
        操作记录
        <span className="text-muted-foreground text-xs font-normal">派单至今 · 东八区</span>
      </h3>
      <ol>
        {task.history.map((entry, index) => {
          const resubmitted = entry.action === "submit" && task.history[index - 1]?.action === "return";
          const returned = entry.action === "return";
          const sequence = index + 1;
          return (
            <li
              key={sequence}
              className="relative flex gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3.5 not-last:before:border-l last:pb-0"
            >
              <span className="bg-card text-muted-foreground relative grid size-7 shrink-0 place-items-center rounded-full border text-xs tabular-nums">
                {sequence}
              </span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className={returned ? "font-medium text-red-700 dark:text-red-300" : "font-medium"}>
                    {resubmitted ? "重新提交" : actions[entry.action]}
                  </strong>
                  <span className="text-muted-foreground text-xs">{roles[entry.role].name}</span>
                  <time className="text-muted-foreground text-xs tabular-nums" dateTime={entry.at}>
                    {timestamp(entry.at)}
                  </time>
                </div>
                <p className="mt-1 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">
                  {entry.note || "未填写审核意见"}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="text-muted-foreground border-t pt-3 text-xs leading-relaxed">
        仅展示虚构任务的派单、提交和审核记录。未接入现场照片、巡检轨迹或实际作业起止时间。
      </p>
    </div>
  );
}

type Props = { item: Inspection; refresh: () => void };

function HistoryDetail({ item, refresh }: Props) {
  const { role, station } = useStation();
  const path = stationPath(station.id, `inspections/${encodeURIComponent(item.id)}/history`);
  const history = useResource<Task & Inspection>(role, path);
  if (!history.data) return <Pending {...history} />;
  return (
    <>
      {item.version !== history.data.version && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          任务已更新，以下为最新记录。
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw />
            刷新列表
          </Button>
        </div>
      )}
      <Timeline task={history.data} />
    </>
  );
}

export function HistorySheet({ item, refresh }: Props) {
  const { station } = useStation();
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="text-(--series-primary)" aria-label={`查看任务 ${item.id} 的历史`}>
          <History />
          <span className="hidden @sm:inline">历史</span>
        </Button>
      </SheetTrigger>
      <SheetContent
        showCloseButton={false}
        className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader className="gap-1 border-b pr-12">
          <SheetTitle>历史回溯 · {item.title}</SheetTitle>
          <SheetDescription className="text-xs leading-relaxed [overflow-wrap:anywhere]">
            {station.name} · 方案 {item.planId}
            <br />
            任务编号 {item.id}
          </SheetDescription>
          <SheetClose asChild>
            <Button className="absolute top-3 right-3" variant="ghost" size="icon-sm" aria-label="关闭历史回溯">
              <X />
            </Button>
          </SheetClose>
        </SheetHeader>
        <div className="p-4">
          <HistoryDetail item={item} refresh={refresh} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
