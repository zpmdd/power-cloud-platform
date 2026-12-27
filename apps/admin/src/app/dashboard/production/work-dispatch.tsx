import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

import { useStation } from "../_components/scope";
import { DispatchDialog } from "./dispatch-dialog";
import { PlanEditor } from "./plan-editor";
import { datesFor, type Plan, type ProductionTask, scheduleError, versionedPlans } from "./production";
import { ScheduleFields } from "./schedule-fields";
import { ExecutionItems } from "./work-plans";

type Props = {
  plans: Plan[];
  currentProject?: string;
  issued: (tasks: ProductionTask[]) => void;
  refresh: () => void;
};

export function WorkDispatch({ plans, currentProject, issued, refresh }: Props) {
  const { station, role, month } = useStation();
  const [planId, setPlanId] = useState("");
  const [dates, setDates] = useState(() => datesFor(month));
  const [dialog, setDialog] = useState<"edit" | "assign">();
  const plan = plans.find((row) => row.id === planId && row.stationId === station.id);
  const operator = role === "operator";
  const editable = operator && versionedPlans(plans);
  const close = () => setDialog(undefined);
  let notice = "任务和执行项取自所选方案，修改方案将保留已下达记录。";
  if (!plans.length) notice = "本站暂无生产方案。";
  if (plan && !plan.items.length) notice = "请先维护方案执行项。";
  return (
    <section className="panel min-w-0">
      <div className="grid gap-4 border-b p-4 sm:grid-cols-2 @4xl:grid-cols-3">
        <div className="space-y-1 text-sm">
          <h2 className="font-medium">项目部</h2>
          <p className="wrap-anywhere">
            {currentProject?.trim() ? currentProject : "本站未提供"} · {station.name}
          </p>
        </div>
        <div className="space-y-1 text-sm">
          <h2 className="font-medium">年度</h2>
          <p>{dates.startDate.slice(0, 4) || "—"} · 按计划开始日期</p>
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="dispatch-plan">工作计划（必选）</Label>
          <select
            id="dispatch-plan"
            required
            value={planId}
            onChange={(event) => setPlanId(event.target.value)}
            className="bg-background h-9 w-full rounded-md border px-2 text-sm"
          >
            <option value="">请选择工作计划</option>
            {plans.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} · {row.id}
              </option>
            ))}
          </select>
        </div>
        <dl className="col-span-full grid gap-4 text-sm sm:grid-cols-2 @4xl:grid-cols-3">
          <div className="col-span-full">
            <dt className="font-medium">工作任务</dt>
            <dd className="mt-1 wrap-anywhere whitespace-pre-wrap">{plan?.title || "—"}</dd>
          </div>
          <div>
            <dt className="font-medium">任务类别</dt>
            <dd className="mt-1 wrap-anywhere">{plan?.category || "—"}</dd>
          </div>
          <div>
            <dt className="font-medium">执行周期</dt>
            <dd className="mt-1 wrap-anywhere">{plan?.cycle || "—"}</dd>
          </div>
          <div>
            <dt className="font-medium">方案说明</dt>
            <dd className="mt-1 wrap-anywhere whitespace-pre-wrap">{plan?.description || "—"}</dd>
          </div>
        </dl>
        <fieldset className="col-span-full">
          <legend className="mb-2 text-sm font-medium">计划起止日期（均必填）</legend>
          <ScheduleFields value={dates} change={setDates} disabled={!operator} months={plan?.months} />
        </fieldset>
      </div>
      <ExecutionItems
        plan={plan}
        actions={
          editable &&
          plan && (
            <Button size="sm" variant="outline" onClick={() => setDialog("edit")}>
              维护方案执行项
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
        <p className="text-muted-foreground text-xs">
          {notice}
          {operator ? " 确认后直接下达。" : " 只读"}
        </p>
        {operator && (
          <Button
            disabled={!plan?.items.length || !!scheduleError(dates, plan?.months)}
            onClick={() => setDialog("assign")}
          >
            核对并下达
          </Button>
        )}
      </div>
      {editable && plan && dialog === "edit" && (
        <PlanEditor plan={plan} plans={plans} saved={refresh} close={close} refresh={refresh} />
      )}
      {operator && plan && dialog === "assign" && (
        <DispatchDialog
          plan={plan}
          plans={plans}
          initialSchedule={dates}
          batch={false}
          currentProject={currentProject}
          close={close}
          refresh={refresh}
          issued={issued}
        />
      )}
    </section>
  );
}
