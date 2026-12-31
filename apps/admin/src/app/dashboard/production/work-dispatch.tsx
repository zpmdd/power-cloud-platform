import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { WorkDispatchScope } from "./cross-dialog";
import { sameDates } from "./dispatch-dates";
import { DispatchDialog } from "./dispatch-dialog";
import { draft, ItemEditor, PlanEditor, readDraft } from "./plan-editor";
import {
  currentWorkTasks,
  type Item,
  type Plan,
  type ProductionTask,
  scheduleError,
  versionedPlans,
} from "./production";
import { ScheduleFields, workDispatchDates } from "./schedule-fields";
import { ExecutionItems } from "./work-plans";

type Props = {
  plans: Plan[];
  catalog: Plan[];
  currentProject?: string;
  issued: (tasks: ProductionTask[]) => void;
  refresh: () => void;
};

export function WorkDispatch({ plans, catalog, currentProject, issued, refresh }: Props) {
  const { station, role, month } = useStation();
  const [planId, setPlanId] = useState("");
  const initialDates = workDispatchDates(month, planId);
  const [dates, setDates] = useState(initialDates);
  const [dialog, setDialog] = useState<"edit" | "assign">();
  const [workTaskId, setWorkTaskId] = useState("");
  const source = plans.find((row) => row.id === planId && row.stationId === station.id);
  const tasks = source ? currentWorkTasks(source) : [];
  const selectedTask = tasks.find((task) => task.id === workTaskId);
  let plan = source;
  if (workTaskId) {
    plan = undefined;
    if (source && selectedTask) {
      const { title, category, cycle, months, items } = selectedTask;
      plan = { ...source, title, category, cycle, months, items };
    }
  }
  const operator = role === "operator";
  const editable = operator && versionedPlans(catalog);
  const canAssign = operator && (!workTaskId || (editable && !!currentProject));
  const [year, setYear] = useState(month.slice(0, 4));
  const [changes, setChanges] = useState<Partial<Pick<Plan, "title" | "category" | "cycle">>>({});
  const [remark, setRemark] = useState("");
  const [rows, setRows] = useState<ReturnType<typeof draft>[]>([]);
  const addItemButton = useRef<HTMLButtonElement>(null);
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
  const validYear = /^[1-9][0-9]{3}$/.test(year);
  const invalid = !currentProject || !validYear || !work.title || !work.cycle || rows.length !== extraItems.length;
  const taskChanged = !!(rows.length || Object.keys(changes).length || remark);
  const datesChanged = !sameDates(dates, initialDates);
  const dirty = taskChanged || year !== month.slice(0, 4) || datesChanged;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "继续操作会放弃本次任务修改及附加执行项。");
  useScopeChangeNotice(dirty ? "请提交或重置本次下达内容。" : undefined, { month: true, navigation: true });
  const close = () => setDialog(undefined);
  function switchWork(nextPlan: string, nextTask: string) {
    const apply = () => {
      setPlanId(nextPlan);
      setDates(workDispatchDates(month, nextPlan, datesChanged ? dates : undefined));
      setWorkTaskId(nextTask);
      setChanges({});
      setRows([]);
      setRemark("");
    };
    if (taskChanged || (!nextPlan && datesChanged)) confirmDiscard(apply);
    else apply();
  }
  function resetWork() {
    setChanges({});
    setRows([]);
    setRemark("");
    setYear(month.slice(0, 4));
    setDates(initialDates);
  }
  let notice: string | undefined;
  if (editable && !currentProject) notice = "本站项目部暂未取得。";
  else if (editable && plan && invalid) {
    if (!validYear) notice = "年度须为四位数字，首位不能为零。";
    else if (!work.title || !work.cycle) notice = "请填写工作任务和执行周期。";
    else notice = "请补全或修正新增执行项。";
  }
  if (!plans.length) notice = "本站暂无可新派的生产方案。";
  if (workTaskId && !selectedTask) notice = "原追加任务已不在当前编排，请重新选择。";
  if (plan && !plan.items.length) notice = "请先维护方案执行项。";
  const single = (
    <>
      <div className="grid gap-4 border-b p-4 @2xl:grid-cols-[minmax(9rem,1fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-2 text-sm">
          <Label htmlFor="dispatch-year">年度（必填）</Label>
          <Input
            id="dispatch-year"
            inputMode="numeric"
            required
            pattern="[1-9][0-9]{3}"
            maxLength={4}
            value={editable || (!planId && !dates.startDate) ? year : dates.startDate.slice(0, 4)}
            disabled={!editable}
            onChange={(event) => setYear(event.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor="dispatch-plan">工作计划（必选）</Label>
          <select
            id="dispatch-plan"
            title={source && `${source.name} · ${source.id}`}
            required
            value={planId}
            onChange={(event) => switchWork(event.target.value, "")}
            className="bg-background h-8 w-full min-w-0 rounded-lg border px-2.5 text-sm"
          >
            <option value="">请选择工作计划</option>
            {plans.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} · {row.id}
              </option>
            ))}
          </select>
        </div>
        {source && (tasks.length > 0 || !!workTaskId) && (
          <div className="col-span-full min-w-0 space-y-2">
            <Label htmlFor="dispatch-work">方案内工作任务</Label>
            <select
              id="dispatch-work"
              disabled={operator && !editable}
              className="bg-background h-8 w-full min-w-0 rounded-lg border px-2.5 text-sm"
              value={workTaskId}
              onChange={(event) => switchWork(planId, event.target.value)}
            >
              <option value="">主任务 · {source.title}</option>
              {workTaskId && !selectedTask && (
                <option disabled value={workTaskId}>
                  原任务已不在编排 · {workTaskId}
                </option>
              )}
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.category} · {task.title} · {task.id}
                </option>
              ))}
            </select>
            {selectedTask && (
              <p className="text-muted-foreground text-sm">追加任务仅限本次直接下达，批量、导入和预审仍使用主任务。</p>
            )}
          </div>
        )}
        <div className="col-span-full grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-4">
          <div className="col-span-full space-y-2">
            <Label htmlFor="dispatch-title">工作任务（必填）</Label>
            <Textarea
              id="dispatch-title"
              disabled={!editable || !plan}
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
              disabled={!editable || !plan}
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
              disabled={!editable || !plan}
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
          <div className="col-span-full @4xl:col-span-2">
            <ScheduleFields
              work
              awaitingPlan={!planId}
              value={dates}
              change={setDates}
              disabled={!operator}
              months={plan?.months}
            />
          </div>
          <fieldset disabled={!editable || !plan} className="col-span-full min-w-0 space-y-2">
            <Label htmlFor="dispatch-remark">备注</Label>
            <Textarea
              id="dispatch-remark"
              maxLength={1000}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
            />
            {plan?.description && (
              <p className="text-muted-foreground text-sm wrap-anywhere whitespace-pre-wrap">
                方案说明　{plan.description}
              </p>
            )}
          </fieldset>
        </div>
      </div>
      <ExecutionItems
        plan={plan}
        actions={
          editable && !planId ? (
            <Button type="button" size="sm" variant="outline" disabled title="请先选择工作计划">
              新增执行项
            </Button>
          ) : (
            editable &&
            plan && (
              <>
                <Button
                  ref={addItemButton}
                  size="sm"
                  variant="outline"
                  onClick={() => setRows([...rows, draft({ id: crypto.randomUUID(), label: "", type: "text" })])}
                >
                  新增执行项
                </Button>
                <Button size="sm" variant="outline" disabled={dirty} onClick={() => setDialog("edit")}>
                  维护方案执行项
                </Button>
              </>
            )
          )
        }
      />
      {plan && rows.length > 0 && (
        <div className="px-4">
          <h3 className="py-2 text-sm font-medium">本单附加执行项</h3>
          {rows.map((row, i) => (
            <ItemEditor
              key={row.id}
              row={row}
              position={plan.items.length + i + 1}
              disabled={!editable}
              addButton={addItemButton}
              change={(patch) => setRows(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)))}
              remove={() => setRows(rows.filter((r) => r.id !== row.id))}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-3 border-t p-4">
        {notice && (
          <p role="status" className="text-muted-foreground text-sm">
            {notice}
          </p>
        )}
        {!operator && <span className="text-muted-foreground text-sm">只读</span>}
        {taskChanged && <span className="text-muted-foreground text-sm">本次修改不改变原方案</span>}
        {dirty && (
          <Button variant="outline" onClick={() => confirmDiscard(resetWork)}>
            重置本次修改
          </Button>
        )}
        {operator && (
          <Button
            disabled={
              !canAssign || !plan?.items.length || !!scheduleError(dates, plan?.months) || (editable && invalid)
            }
            onClick={() => setDialog("assign")}
          >
            核对下达
          </Button>
        )}
      </div>
      {editable && plan && source && dialog === "edit" && (
        <PlanEditor plan={source} task={selectedTask} plans={catalog} saved={refresh} close={close} refresh={refresh} />
      )}
      {canAssign && plan && dialog === "assign" && (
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
          individual={
            editable && currentProject ? { project: currentProject, work, workTaskId: selectedTask?.id } : undefined
          }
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
    </>
  );
  return (
    <section className="panel min-w-0">
      <WorkDispatchScope editable={editable} dirty={dirty} currentProject={currentProject} refresh={refresh}>
        {single}
      </WorkDispatchScope>
    </section>
  );
}
