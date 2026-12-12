import { useState } from "react";

import { Archive, ArrowLeft, ClipboardPlus, CornerUpLeft, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { allowedActions, roles, type Task, type TaskAction, timestamp } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";

const actions = {
  assign: { name: "生成任务", icon: ClipboardPlus },
  submit: { name: "提交审核", icon: Send },
  return: { name: "退回补充", icon: CornerUpLeft },
  archive: { name: "审核归档", icon: Archive },
};

function Timeline({ task }: { task: Task }) {
  return (
    <div className="space-y-4 p-4 @xl:p-5">
      <h3 className="panel-title">
        处理记录 <span className="text-muted-foreground ml-1 text-xs font-normal">东八区</span>
      </h3>
      <ol className="space-y-0">
        {task.history.map((entry, index) => {
          const { name, icon: Icon } = actions[entry.action];
          const resubmitted = entry.action === "submit" && task.history[index - 1]?.action === "return";
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: History is append-only, with one row per task version, and timestamps can repeat.
              key={index + 1}
              className="relative flex gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3.5 not-last:before:border-l last:pb-0"
            >
              <span className="bg-card text-muted-foreground relative grid size-7 shrink-0 place-items-center rounded-full border">
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <strong className="text-[0.8125rem] font-medium">{resubmitted ? "重新提交" : name}</strong>
                  <span className="text-muted-foreground text-xs">{roles[entry.role].name}</span>
                  <time dateTime={entry.at} className="text-muted-foreground text-xs tabular-nums @2xl:ml-auto">
                    {timestamp(entry.at)}
                  </time>
                </div>
                {entry.note && (
                  <p className="mt-1 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">
                    {entry.note}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const resultText = { submit: "巡检结果已提交", return: "已退回，等待补充", archive: "任务已归档" };

export function TaskDetail({ task, saved, refresh }: { task: Task; saved: (task: Task) => void; refresh: () => void }) {
  const { role, station } = useStation();
  const available = allowedActions(role, task.status);
  const submitting = available.includes("submit");
  const reviewing = available.includes("archive");
  const [note, setNote] = useState(submitting ? task.result : "");
  const [confirming, setConfirming] = useState(false);
  const { busy, failure, execute } = useOperation();
  const blocked = busy || Boolean(failure?.conflict);
  const waiting = task.status === "submitted" ? "等待审核员处理。" : "等待运行员填报巡检结果。";
  const last = task.history[task.history.length - 1];

  function perform(action: TaskAction) {
    if (blocked || !available.includes(action) || (action !== "archive" && !note.trim())) return;
    setConfirming(false);
    void execute(
      (signal) =>
        jsonRequest<Task>(role, stationPath(station.id, `tasks/${encodeURIComponent(task.id)}/actions`), signal, {
          method: "POST",
          body: { action, note: note.trim(), version: task.version },
        }),
      (next) => {
        saved(next);
        toast.success(resultText[action]);
      },
    );
  }
  return (
    <>
      <div className="space-y-4 border-b p-4 text-sm @xl:p-5">
        {last.action === "return" && (
          <div className="space-y-1 rounded-lg bg-red-500/5 p-3 text-red-700 dark:text-red-300">
            <p className="flex items-center gap-2 font-medium">
              <CornerUpLeft className="size-4" />
              退回原因
            </p>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{last.note}</p>
          </div>
        )}
        {task.result && !submitting && (
          <div className="space-y-1.5">
            <h3 className="font-medium">巡检结果</h3>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">{task.result}</p>
          </div>
        )}
        {available.length > 0 ? (
          <>
            <div className="space-y-2">
              <Label htmlFor="task-note">{submitting ? "巡检结果" : "审核意见"}</Label>
              <Textarea
                id="task-note"
                required={submitting}
                maxLength={1000}
                disabled={blocked}
                value={note}
                rows={4}
                className="min-h-24"
                onChange={(event) => setNote(event.target.value)}
                placeholder={
                  submitting ? "记录现场检查情况、发现的问题和处理结果" : "退回时请说明需补充的内容，归档时可选填"
                }
              />
            </div>
            <Failure failure={failure} onRefresh={refresh} />
            <div className="flex flex-wrap justify-end gap-2">
              {submitting && (
                <Button disabled={blocked || !note.trim()} onClick={() => perform("submit")}>
                  <Send />
                  {task.status === "returned" ? "重新提交" : "提交审核"}
                </Button>
              )}
              {reviewing && (
                <>
                  <Button variant="outline" disabled={blocked || !note.trim()} onClick={() => perform("return")}>
                    <ArrowLeft />
                    退回补充
                  </Button>
                  <Button disabled={blocked} onClick={() => setConfirming(true)}>
                    <Archive />
                    审核归档
                  </Button>
                  <Dialog open={confirming} onOpenChange={setConfirming}>
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>确认归档这条巡检任务？</DialogTitle>
                        <DialogDescription>
                          {task.title} · #{task.id.slice(0, 8)} 归档后将保留全部处理记录，无法再次退回。
                        </DialogDescription>
                      </DialogHeader>
                      <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirming(false)}>
                          取消
                        </Button>
                        <Button onClick={() => perform("archive")}>确认归档</Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </>
              )}
            </div>
          </>
        ) : (
          <p className="text-muted-foreground text-[0.8125rem]">
            {task.status === "archived" ? "任务已归档，处理记录只读。" : waiting}
          </p>
        )}
      </div>
      <Timeline task={task} />
    </>
  );
}
