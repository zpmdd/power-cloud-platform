import { useState } from "react";

import { Info, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperation } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useWorkspace } from "../_components/workspace/workspace";
import { RowInfo } from "../organization/list-tools";
import { taskYear } from "../tasks/_components/work-task";
import { DispatchValue } from "./dispatch-value";
import { canAssign, createTask, type PlanRow } from "./plan-data";
import { assignmentFields, dateProblem, matchesPeriod, periodLabel } from "./plan-dates";

export function Assign({ plan, reload }: { plan: PlanRow; reload: () => void }) {
  const { role, station, update } = useStation();
  const { openPage } = useWorkspace();
  const { busy, failure, execute } = useOperation();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [year, setYear] = useState("");
  const [occurrence, setOccurrence] = useState("");
  const { fields, issue: fieldIssue } = assignmentFields(year.trim(), occurrence.trim());
  const issue = dateProblem(start, end) ?? fieldIssue;
  const blocked = busy || Boolean(failure?.conflict);
  if (!canAssign(role, plan)) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(show) => {
        if (busy) return;
        if (show) {
          setStart("");
          setEnd("");
          setYear("");
          setOccurrence("");
        }
        setOpen(show);
      }}
    >
      <DialogTrigger asChild>
        <Button aria-label={`生成任务 · ${plan.name}`}>
          <Plus />
          生成任务
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            生成巡检任务{" "}
            <RowInfo label="计划日期与任务年度" icon={<Info aria-hidden />}>
              只填开始日期按单日安排。年度可与开始年不同，留空按计划开始年筛选。第几次为本单序号。
            </RowInfo>
          </DialogTitle>
          <DialogDescription>{station.name} · 生成一张待填报任务</DialogDescription>
        </DialogHeader>
        <div className="bg-muted/60 space-y-1 rounded-lg p-3 [overflow-wrap:anywhere]">
          <span className="text-muted-foreground text-xs">方案编号 {plan.id}</span>
          <p className="font-medium">{plan.name}</p>
          {"legacy" in plan ? (
            <p className="text-muted-foreground text-xs">旧版方案无版本信息，无法指定计划日期、年度和巡检次数。</p>
          ) : (
            <p className="text-muted-foreground text-xs">
              方案 V{plan.version} · 已启用 · {plan.cycle} · 关联 {plan.bindings.length} 项标准
            </p>
          )}
          <p className="text-sm">
            下达前累计派发 <DispatchValue plan={plan} detailed />
          </p>
        </div>
        <form
          id="create-inspection"
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked || issue || !fields) return;
            void execute(
              (signal) => createTask(role, station.id, plan, start, signal, end, fields),
              (task) => {
                setOpen(false);
                update({ taskId: task.id });
                const version = task.planVersion ? `V${task.planVersion}` : "版本未记录";
                const times = task.occurrence ? ` · 第${task.occurrence}次` : "";
                const receipt = `${station.name} · 任务 ${task.id} V${task.version} · 方案 ${task.planId} ${version} · 年度 ${taskYear(task) || "未记录"}${times}`;
                if (!("legacy" in plan) && task.planVersion !== plan.version) {
                  toast.warning("巡检任务已生成，服务未确认方案版本，请核对任务中的巡检项目和计划日期。", {
                    description: receipt,
                  });
                } else if (start && !matchesPeriod(task, start, end)) {
                  toast.warning("巡检任务已生成，回执与所选计划日期不符，请核对任务，避免重复派单。", {
                    description: `${receipt} · 所选 ${periodLabel(start, end)}，回执 ${periodLabel(task.plannedDate, task.plannedEndDate)}`,
                  });
                } else if (
                  (fields.workYear !== undefined && task.workYear !== fields.workYear) ||
                  (fields.occurrence !== undefined && task.occurrence !== fields.occurrence)
                ) {
                  toast.warning("巡检任务已生成，回执与所填年度或巡检次数不符，请核对任务，避免重复派单。", {
                    description: receipt,
                  });
                } else {
                  toast.success("巡检任务已生成", {
                    description: `${receipt} · 首派计划 ${periodLabel(task.plannedDate, task.plannedEndDate)}`,
                  });
                }
                openPage("/dashboard/tasks");
              },
            );
          }}
        >
          {!("legacy" in plan) && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="planned-date">计划开始日期（选填）</Label>
                  <Input
                    id="planned-date"
                    type="date"
                    name="plannedDate"
                    value={start}
                    onChange={(event) => setStart(event.target.value)}
                    min="0001-01-01"
                    max="9999-12-31"
                    disabled={blocked}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="planned-end-date">计划结束日期（选填）</Label>
                  <Input
                    id="planned-end-date"
                    type="date"
                    name="plannedEndDate"
                    value={end}
                    onChange={(event) => setEnd(event.target.value)}
                    min={start || "0001-01-01"}
                    max="9999-12-31"
                    disabled={blocked}
                  />
                </div>
              </div>
              {!start && !end && (
                <p className="text-muted-foreground text-sm">未指定日期，按派单当天（北京时间）安排。</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="work-year">年度（选填）</Label>
                  <Input
                    id="work-year"
                    name="workYear"
                    inputMode="numeric"
                    placeholder="四位年度"
                    value={year}
                    onChange={(event) => setYear(event.target.value)}
                    disabled={blocked}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="occurrence">第几次（选填）</Label>
                  <Input
                    id="occurrence"
                    name="occurrence"
                    inputMode="numeric"
                    placeholder="正整数"
                    value={occurrence}
                    onChange={(event) => setOccurrence(event.target.value)}
                    disabled={blocked}
                  />
                </div>
              </div>
              {issue && (
                <p role="alert" className="text-destructive text-sm">
                  {issue}
                </p>
              )}
            </>
          )}
        </form>
        <Failure failure={failure} onRefresh={reload} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button type="submit" form="create-inspection" disabled={blocked || Boolean(issue)}>
            {busy ? "正在生成…" : "确认生成"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
