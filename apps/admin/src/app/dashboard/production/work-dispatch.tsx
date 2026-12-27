import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { DispatchDialog } from "./dispatch-dialog";
import { draft, ItemEditor, PlanEditor, readDraft } from "./plan-editor";
import { datesFor, type Item, type Plan, type ProductionTask, scheduleError, versionedPlans } from "./production";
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
  const [year, setYear] = useState(month.slice(0, 4));
  const [changes, setChanges] = useState<Partial<Pick<Plan, "title" | "category" | "cycle">>>({});
  const [remark, setRemark] = useState("");
  const [rows, setRows] = useState<ReturnType<typeof draft>[]>([]);
  const extraItems = rows.map(readDraft).filter((item): item is Item => typeof item !== "string");
  const title = changes.title ?? plan?.title ?? "";
  const category = changes.category ?? plan?.category ?? "";
  const cycle = changes.cycle ?? plan?.cycle ?? "";
  const work = {
    year,
    title: trimFormText(title),
    category: trimFormText(category) || plan?.category || "",
    cycle: trimFormText(cycle),
    remark: trimFormText(remark),
    extraItems,
  };
  const invalid =
    !currentProject || !/^[1-9][0-9]{3}$/.test(year) || !work.title || !work.cycle || rows.length !== extraItems.length;
  const taskChanged = !!(rows.length || Object.keys(changes).length || remark);
  const initialDates = datesFor(month);
  const dirty =
    taskChanged ||
    year !== month.slice(0, 4) ||
    dates.startDate !== initialDates.startDate ||
    dates.endDate !== initialDates.endDate;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "继续操作会放弃本次任务修改及附加执行项。");
  useScopeChangeNotice(dirty ? "请提交或重置本次下达内容。" : undefined, { month: true, navigation: true });
  const close = () => setDialog(undefined);
  function resetWork() {
    setChanges({});
    setRows([]);
    setRemark("");
    setYear(month.slice(0, 4));
    setDates(initialDates);
  }
  let notice = editable ? "本次填写只保存在新工单。提交后再核对下达内容。" : "按所选方案生成任务。";
  if (!plans.length) notice = "本站暂无生产方案。";
  if (plan && !plan.items.length) notice = "请先维护方案执行项。";
  return (
    <section className="panel min-w-0">
      <div className="grid gap-4 border-b p-4 sm:grid-cols-2 @4xl:grid-cols-3">
        <div className="space-y-1 text-sm">
          <Label htmlFor="dispatch-project">项目部（必填）</Label>
          <select
            className="bg-background h-9 w-full rounded-md border px-2 text-sm"
            id="dispatch-project"
            disabled={!currentProject || !operator}
            required
          >
            <option value={currentProject ?? ""}>
              {currentProject ?? "本站未提供"} · {station.name}
            </option>
          </select>
        </div>
        <div className="space-y-1 text-sm">
          <Label htmlFor="dispatch-year">年度（必填）</Label>
          <Input
            id="dispatch-year"
            inputMode="numeric"
            required
            pattern="[1-9][0-9]{3}"
            maxLength={4}
            value={editable ? year : dates.startDate.slice(0, 4)}
            disabled={!editable}
            onChange={(event) => setYear(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="dispatch-plan">工作计划（必选）</Label>
          <select
            id="dispatch-plan"
            required
            value={planId}
            onChange={(event) => {
              const id = event.target.value;
              if (taskChanged)
                confirmDiscard(() => {
                  setPlanId(id);
                  setChanges({});
                  setRows([]);
                  setRemark("");
                });
              else setPlanId(id);
            }}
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
        <fieldset disabled={!editable || !plan} className="col-span-full grid gap-4 sm:grid-cols-2">
          <div className="col-span-full space-y-2">
            <Label htmlFor="dispatch-title">工作任务（必填）</Label>
            <Textarea
              id="dispatch-title"
              placeholder="请输入工作任务"
              required
              maxLength={1000}
              value={title}
              onChange={(e) => setChanges({ ...changes, title: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="dispatch-category">任务类别</Label>
            <Input
              id="dispatch-category"
              list="dispatch-categories"
              placeholder="默认沿用方案类别"
              maxLength={224}
              value={category}
              onChange={(e) => setChanges({ ...changes, category: e.target.value })}
            />
            <datalist id="dispatch-categories">
              {Array.from(new Set(plans.map((row) => row.category)), (v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </div>
          <div className="space-y-2">
            <Label htmlFor="dispatch-cycle">执行周期（必填）</Label>
            <Input
              id="dispatch-cycle"
              list="dispatch-cycles"
              required
              maxLength={224}
              value={cycle}
              onChange={(e) => setChanges({ ...changes, cycle: e.target.value })}
            />
            <datalist id="dispatch-cycles">
              {Array.from(new Set(plans.map((row) => row.cycle)), (v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </div>
          <div className="col-span-full space-y-2">
            <Label htmlFor="dispatch-remark">备注</Label>
            <Textarea
              id="dispatch-remark"
              maxLength={1000}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
            />
            {plan?.description && (
              <p className="text-muted-foreground text-xs wrap-anywhere whitespace-pre-wrap">
                方案说明　{plan.description}
              </p>
            )}
          </div>
        </fieldset>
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
            <>
              <Button
                size="sm"
                onClick={() => setRows([...rows, draft({ id: crypto.randomUUID(), label: "", type: "text" })])}
              >
                新增执行项
              </Button>
              <Button size="sm" variant="outline" disabled={dirty} onClick={() => setDialog("edit")}>
                维护方案执行项
              </Button>
            </>
          )
        }
      />
      {plan && rows.length > 0 && (
        <div className="px-4">
          <p className="text-muted-foreground py-2 text-xs">以下执行项仅添加到本次任务。</p>
          {rows.map((row, i) => (
            <ItemEditor
              key={row.id}
              row={row}
              position={plan.items.length + i + 1}
              disabled={!editable}
              change={(patch) => setRows(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)))}
              remove={() => setRows(rows.filter((r) => r.id !== row.id))}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4">
        <p className="text-muted-foreground text-xs">
          {notice}
          {editable && !currentProject && " 请等待站点档案提供项目部。"}
          {editable && !!plan && invalid && currentProject && " 请核对年度、工作任务、执行周期和新增执行项。"}

          {operator ? " 确认后直接下达。" : " 只读"}
        </p>
        {dirty && (
          <Button variant="outline" onClick={() => confirmDiscard(resetWork)}>
            重置本次修改
          </Button>
        )}
        {operator && (
          <Button
            disabled={!plan?.items.length || !!scheduleError(dates, plan?.months) || (editable && invalid)}
            onClick={() => setDialog("assign")}
          >
            提交并核对
          </Button>
        )}
      </div>
      {editable && plan && dialog === "edit" && (
        <PlanEditor plan={plan} plans={plans} saved={refresh} close={close} refresh={refresh} />
      )}
      {operator && plan && dialog === "assign" && (
        <DispatchDialog
          plan={
            editable
              ? {
                  ...plan,
                  title: work.title,
                  category: work.category,
                  cycle: work.cycle,
                  items: [...plan.items, ...extraItems],
                }
              : plan
          }
          individual={editable && currentProject ? { project: currentProject, work } : undefined}
          plans={plans}
          initialSchedule={dates}
          batch={false}
          currentProject={currentProject}
          close={close}
          refresh={() => confirmDiscard(refresh)}
          issued={issued}
        />
      )}
      {discardDialog}
    </section>
  );
}
