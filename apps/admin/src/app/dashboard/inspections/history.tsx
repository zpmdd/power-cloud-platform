import { useRef, useState } from "react";

import { RefreshCw, X } from "lucide-react";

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
import {
  type Answer,
  type InspectionItem,
  type InspectionReading,
  number,
  type PhotoRef,
  roles,
  statusNames,
} from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { PhotoGallery } from "../tasks/_components/photo-gallery";
import { PlanPeriod } from "../tasks/_components/plan-period";
import { hasTaskHistory, hasWithdrawal, taskEventNote, verifiedWithdrawal } from "../tasks/_components/task-history";
import { type Inspection, inspectionTime, matchesRetention, statusColor } from "./inspection";

const actions = {
  assign: "派单",
  withdraw: "原号已撤派",
  reschedule: "调整计划日期",
  submit: "提交结果",
  return: "退回补充",
  archive: "审核归档",
};
const types = { text: "文本", number: "数字", choice: "单选", multiChoice: "多选" };

function ItemHistory({ items, answers, open }: { items: InspectionItem[]; answers?: Answer[]; open: boolean }) {
  const values = new Map(answers?.map(({ itemId, value }) => [itemId, value]));
  return (
    <details open={open} className="mt-2 rounded-lg border text-(length:--work-body)">
      <summary className="cursor-pointer px-3 py-2 font-medium text-(--series-primary)">
        {answers ? "本次填报" : "派单项目"} · {items.length} 项
      </summary>
      <ul className="[overflow-wrap:anywhere]">
        {items.map((item) => {
          const value = values.get(item.id);
          return (
            <li key={item.id} className="space-y-1.5 border-t p-3">
              <p className="font-medium">
                {item.target} · {item.name}
              </p>
              {answers && (
                <p className="bg-muted/60 rounded-md px-2 py-1.5 whitespace-pre-wrap">
                  <span className="text-muted-foreground mr-2 text-(length:--work-note)">
                    {types[item.inputType]}结果
                  </span>
                  {Array.isArray(value) ? value.join("、") : (value ?? "未记录")}
                </p>
              )}
              <div className="text-muted-foreground space-y-1 leading-relaxed text-(length:--work-note)">
                <p>
                  {item.standardName} · V{item.standardVersion}
                </p>
                <p>标准　{item.standard}</p>
                <p>方法　{item.method}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function SubmissionPhotos({
  taskId,
  photos,
  round,
  latest,
}: {
  taskId: string;
  photos?: PhotoRef[];
  round: number;
  latest: boolean;
}) {
  const [open, setOpen] = useState(latest);
  if (!photos?.length) {
    return (
      <p className="text-muted-foreground mt-2 text-(length:--work-note)">
        第 {round} 次提交 · {photos ? "未附照片" : "无照片记录"}
      </p>
    );
  }
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mt-2 rounded-lg border text-(length:--work-body)"
    >
      <summary className="cursor-pointer px-3 py-2 font-medium text-(--series-primary)">
        第 {round} 次提交 · 巡检照片 {photos.length} 张 · 虚构样例
      </summary>
      {open && (
        <div className="border-t p-3">
          <PhotoGallery taskId={taskId} photos={photos} origin={`第 ${round} 次提交`} />
        </div>
      )}
    </details>
  );
}

export function InspectionTimeline({ task }: { task: InspectionReading & Partial<Inspection> }) {
  const retained = hasWithdrawal(task);
  if (
    retained &&
    (!verifiedWithdrawal(task) ||
      ("assignedAt" in task &&
        (task.assignedAt !== task.history[0].at ||
          task.updatedAt !== task.history.at(-1)?.at ||
          task.submitCount !== 0 ||
          task.returnCount !== 0)))
  ) {
    return <p role="alert">原号 {task.id} · 撤派资料待核 · 只读。请核实首派原件和完整履历。</p>;
  }
  if (!retained && !hasTaskHistory(task)) return <p role="alert">巡检流转记录不完整，请核实后刷新。</p>;
  const items = task.inspectionItems ?? [];
  const lastSubmission = task.history.findLastIndex((entry) => entry.action === "submit");
  let round = 0;
  return (
    <div className="space-y-4 wrap-anywhere text-(length:--work-body)">
      <div className="bg-muted/60 space-y-2 rounded-lg p-3 text-(length:--work-body)">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-medium">
            {!retained && <span aria-hidden className={`size-2 rounded-full ${statusColor[task.status]}`} />}
            {retained ? "已撤派 · 只读" : statusNames[task.status]}
          </span>
          <span>任务 V{task.version}</span>
          {retained ? (
            <span>
              {task.title} · 原号 {task.id}
            </span>
          ) : (
            <>
              {task.submitCount !== undefined && <span>提交 {number(task.submitCount)} 次</span>}
              {task.returnCount !== undefined && <span>退回 {number(task.returnCount)} 次</span>}
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 tabular-nums">
          <PlanPeriod task={task} />
          {retained && <span>原方案 {task.planId}</span>}
          {retained && task.workYear && <span>任务年度 {task.workYear}</span>}
          {retained && task.occurrence && <span>第 {task.occurrence} 次</span>}
          <span>方案版本 {task.planVersion ? `V${task.planVersion}` : "未记录"}</span>
          <span>{items.length ? `巡检项目 ${items.length} 项` : "文字填报"}</span>
          <span>执行周期 {task.cycle ?? "未记录"}</span>
          <span className="w-full [overflow-wrap:anywhere]">派单时工作计划 {task.workPlan ?? "未记录"}</span>
        </div>
        {retained ? (
          <p className="border-t pt-2">保留原派单及调整记录，不计入有效任务、执行或审核。</p>
        ) : (
          <div className="space-y-1 border-t pt-2">
            <h3 className="text-muted-foreground text-(length:--work-note)">最近一次填报结果</h3>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{task.result || "尚未提交"}</p>
          </div>
        )}
      </div>
      <h3 className="flex items-center justify-between gap-2 font-medium">
        操作记录
        <span className="text-muted-foreground font-normal text-(length:--work-note)">流转时间 · 东八区</span>
      </h3>
      <ol>
        {task.history.map((entry, index) => {
          if (entry.action === "submit") round += 1;
          const resubmitted = entry.action === "submit" && task.history[index - 1]?.action === "return";
          const returned = entry.action === "return";
          const sequence = index + 1;
          return (
            <li
              key={sequence}
              className="relative flex gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3.5 not-last:before:border-l last:pb-0"
            >
              <span className="bg-card text-muted-foreground relative grid size-7 shrink-0 place-items-center rounded-full border text-(length:--work-note) tabular-nums">
                {sequence}
              </span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <strong className={returned ? "font-medium text-red-700 dark:text-red-300" : "font-medium"}>
                    {resubmitted ? "重新提交" : actions[entry.action]}
                  </strong>
                  <span className="text-muted-foreground text-(length:--work-note)">{roles[entry.role].name}</span>
                  {retained && <span>V{sequence}</span>}
                  <time className="text-muted-foreground text-(length:--work-note) tabular-nums" dateTime={entry.at}>
                    {inspectionTime(entry.at) || entry.at}
                  </time>
                </div>
                {entry.action === "assign" && task.originalSchedule && (
                  <p>
                    首次计划 {task.originalSchedule.plannedDate} 至 {task.originalSchedule.plannedEndDate}
                  </p>
                )}
                <p className="mt-1 leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink) text-(length:--work-body)">
                  {taskEventNote(entry) || "未填写审核意见"}
                </p>
                {items.length > 0 && entry.action === "assign" && (
                  <ItemHistory items={items} open={lastSubmission === -1} />
                )}
                {entry.action === "submit" && (
                  <SubmissionPhotos
                    taskId={task.id}
                    photos={entry.photos}
                    round={round}
                    latest={index === lastSubmission}
                  />
                )}
                {items.length > 0 && entry.action === "submit" && (
                  <ItemHistory items={items} answers={entry.answers ?? []} open={index === lastSubmission} />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

type Props = { item: Inspection; refresh: () => void };

function HistoryDetail({ item, refresh }: Props) {
  const { role, station } = useStation();
  const path =
    item.stationId === station.id
      ? stationPath(station.id, `inspections/${encodeURIComponent(item.id)}/history`)
      : null;
  const history = useResource<InspectionReading & Inspection>(role, path);
  if (!path) return <Pending error="任务与当前站点不符，请刷新列表。" reload={refresh} />;
  if (!history.data) return <Pending {...history} />;
  if (history.data.id !== item.id || history.data.stationId !== station.id) {
    return <Pending error="历史记录与当前站点或任务不符，请重新查询。" reload={history.reload} />;
  }
  if (item.withdrawn && !matchesRetention(item, history.data)) {
    return <Pending error="原号的撤派资料待核，未能确认留存版本或计划，请重新查询。" reload={refresh} />;
  }
  return (
    <>
      {item.version !== history.data.version && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-2 text-(length:--work-note)">
          任务已更新，以下为最新记录。
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw />
            刷新列表
          </Button>
        </div>
      )}
      <InspectionTimeline task={history.data} />
    </>
  );
}

type SheetProps = Props & { open: boolean; onOpenChange: (open: boolean) => void };

export function HistorySheet({ item, refresh, open, onOpenChange }: SheetProps) {
  const { station } = useStation();
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className="text-(--series-primary)" aria-label={`查看任务 ${item.id} 的历史`}>
          查看历史
        </Button>
      </SheetTrigger>
      <SheetContent
        showCloseButton={false}
        className="gap-0 wrap-anywhere data-[side=right]:w-full data-[side=right]:sm:max-w-2xl"
        onOpenAutoFocus={() => {
          // 既可从行按钮打开，也可在定位框回车跨页打开。
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        }}
        onCloseAutoFocus={(event) => {
          if (document.activeElement !== document.body) event.preventDefault();
          else restoreButtonFocus(opener.current, event);
        }}
      >
        <SheetHeader className="pr-12 max-sm:border-b max-sm:py-3 sm:pb-1">
          <SheetTitle>历史回溯 · {item.title}</SheetTitle>
          <SheetClose asChild>
            <Button className="absolute top-3 right-3" variant="ghost" size="icon-sm" aria-label="关闭历史回溯">
              <X />
            </Button>
          </SheetClose>
        </SheetHeader>
        <div className="min-w-0 sm:flex sm:flex-col">
          <SheetDescription className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 px-4 leading-relaxed max-sm:pt-3 sm:border-b sm:pr-12 sm:pb-4">
            <span>{station.name}</span>
            <span className="max-sm:grid max-sm:w-full max-sm:grid-cols-[4.5em_1fr]">
              任务编号 <span className="max-sm:text-balance max-sm:break-all">{item.id}</span>
            </span>
            <span className="max-sm:grid max-sm:w-full max-sm:grid-cols-[4.5em_1fr]">
              方案 <span className="max-sm:text-balance max-sm:break-all">{item.planId}</span>
            </span>
          </SheetDescription>
          <div className="p-4 sm:min-h-[6rem] sm:overflow-y-auto">
            <HistoryDetail item={item} refresh={refresh} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
