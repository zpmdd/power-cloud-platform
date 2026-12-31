import { createContext, type ReactNode, type RefObject, useContext, useLayoutEffect, useRef, useState } from "react";

import { Info, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { RowInfo } from "../organization/list-tools";
import { configurationProblem, currentPlan } from "../plans/plan-data";
import { Issued, PlanDiff } from "./changes";
import {
  type Catalog,
  canReference,
  type EditorActions,
  Items,
  OrderButtons,
  Picker,
  type PlanDetail,
  type PlanImpact,
  type Reference,
  SaveDialog,
  type Standard,
} from "./shared";

export const planStates = { true: "启用", false: "停用" };
export const cycles = ["每日", "每周", "每月", "每季", "每年"];

export function referenceChoices(catalog: Catalog, selected: Reference[], plan?: PlanDetail) {
  const chosen = new Set(selected.map((row) => row.id));
  // 草稿中移除的绑定只能恢复原版，不能借“添加标准”更换版本。
  const original = plan && currentPlan(plan) ? plan : undefined;
  const pinned = new Map(original?.bindings.map((row) => [row.id, row.version]));
  const candidates = catalog.items.filter((row) => canReference(row) && !chosen.has(row.id) && !pinned.has(row.id));
  const restore = original?.standards.filter((row) => !chosen.has(row.id) && pinned.get(row.id) === row.version) ?? [];
  return { candidates, restore };
}

export function focusReferenceControls(group: HTMLElement) {
  // 下拉读取时会卸载，移除或恢复绑定也会替换原按钮。保留用户另选的焦点。
  const doc = group.ownerDocument;
  if (doc.activeElement !== doc.body && doc.activeElement !== group.closest('[role="dialog"]')) return;
  const target =
    group.querySelector<HTMLButtonElement>('[role="combobox"]') ??
    group.querySelector<HTMLButtonElement>("[data-restore-standard]") ??
    group.closest("form")?.querySelector<HTMLInputElement>('[name="reason"]');
  target?.focus();
}

function PlanEditor({ impact, catalog, ...actions }: EditorActions & { impact?: PlanImpact; catalog: Catalog }) {
  const { station, role } = useStation();
  const plan = impact?.plan;
  const [name, setName] = useState(plan?.name ?? "");
  const [workPlan, setWorkPlan] = useState(plan?.workPlan ?? "");
  const [description, setDescription] = useState(plan?.description ?? "");
  const [cycle, setCycle] = useState(plan?.cycle ?? cycles[0]);
  const [count, setCount] = useState(String(plan?.plannedExecutionCount ?? ""));
  const [enabled, setEnabled] = useState(plan?.enabled ?? false);
  const [standards, setStandards] = useState(plan?.standards ?? []);
  const { busy, failure, execute } = useOperation();
  const references = useRef<HTMLDivElement>(null);
  const previous = useRef({ busy, count: standards.length });
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { busy, count: standards.length };
    if (!busy && references.current && (last.busy || last.count !== standards.length)) {
      focusReferenceControls(references.current);
    }
  }, [busy, standards.length]);
  const bindings = standards.map(({ id, version }) => ({ id, version }));
  const { candidates, restore } = referenceChoices(catalog, bindings, plan);
  const duplicate =
    !plan && !!name.trim() && catalog.plans.some((row) => row.name.toLowerCase() === name.trim().toLowerCase());
  const plannedExecutionCount = count.trim() ? Number(count) : null;
  const validCount =
    plannedExecutionCount === null || (/^\d+$/.test(count.trim()) && Number.isSafeInteger(plannedExecutionCount));
  const fields = {
    workPlan: workPlan.trim(),
    description: description.trim(),
    cycle,
    enabled,
    bindings,
    ...(plannedExecutionCount !== null || plan?.plannedExecutionCount != null ? { plannedExecutionCount } : {}),
  };
  const proposal = plan && { ...plan, ...fields, version: plan.version + 1 };
  const changed =
    !plan ||
    fields.workPlan !== plan.workPlan ||
    fields.description !== (plan.description ?? "") ||
    cycle !== plan.cycle ||
    plannedExecutionCount !== (plan.plannedExecutionCount ?? null) ||
    enabled !== plan.enabled ||
    JSON.stringify(bindings) !== JSON.stringify(plan.bindings);
  const names = new Map([...catalog.items, ...(plan?.standards ?? [])].map((row) => [row.id, row.name]));

  function addStandard(id: string) {
    const source = candidates.find((row) => row.id === id);
    if (!source || busy) return;
    void execute(
      async (signal) => {
        const path = stationPath(station.id, `standards/${encodeURIComponent(id)}?version=${source.version}`);
        const item = await jsonRequest<Standard>(role, path, signal);
        if (item.stationId !== station.id || item.id !== id || item.version !== source.version)
          throw new ApiError("所选标准的站点或版本不匹配，未添加。请重新核对标准库。", 400);
        if (item.referenceStopped) throw new ApiError("该标准已停止新引用，请选择其他标准。", 400);
        if (!Array.isArray(item.items) || !item.items.length)
          throw new ApiError("所选版本没有巡视项目，未添加。请选择其他标准。", 400);
        return item;
      },
      (item) => setStandards((current) => [...current, item]),
    );
  }

  return (
    <SaveDialog
      {...actions}
      title={plan ? "配置巡检方案" : "新建巡检方案"}
      initialFocusId={plan ? "work-plan" : "plan-name"}
      path={plan ? `standards/plans/${plan.id}` : "standards/plans"}
      canSave={
        !!name.trim() && !duplicate && !!fields.workPlan && bindings.length > 0 && validCount && changed && !busy
      }
      submitLabel={plan ? "保存配置" : "创建方案"}
      detail={
        plan
          ? `${plan.name} · V${plan.version} · 保存即生效，停用后不能新派。已派任务及其引用不变。`
          : "默认停用，启用后须手动派单。"
      }
      body={plan ? { version: plan.version, ...fields } : { name: name.trim(), ...fields }}
      rawFields={{ name, workPlan, description, plannedExecutionCount: count }}
      expectedPlan={proposal ?? { name: name.trim(), version: 1, ...fields }}
    >
      {impact ? (
        <Issued impact={impact} />
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="plan-name">方案名称</Label>
          <Input
            id="plan-name"
            required
            maxLength={80}
            value={name}
            placeholder="本站唯一，最多 80 字"
            aria-invalid={duplicate}
            onChange={(event) => setName(event.target.value)}
          />
          {duplicate && (
            <p role="alert" className="text-destructive text-sm">
              本站已有同名巡检方案，请修改名称。
            </p>
          )}
        </div>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="work-plan">生产工作计划</Label>
          <Input
            id="work-plan"
            required
            maxLength={80}
            value={workPlan}
            onChange={(event) => setWorkPlan(event.target.value)}
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="inspection-description">方案描述（可选）</Label>
          <Input
            id="inspection-description"
            maxLength={300}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-[1fr_1.2fr_1fr]">
        <div className="grid min-w-0 gap-1.5">
          <span className="text-sm leading-none font-medium">执行周期</span>
          <Picker
            label="执行周期"
            options={Object.fromEntries(cycles.map((value) => [value, value]))}
            value={cycle}
            change={setCycle}
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor="planned-execution-count">计划执行数 / 周期</Label>
          <Input
            id="planned-execution-count"
            inputMode="numeric"
            value={count}
            aria-invalid={!validCount}
            aria-description="仅供核对，不自动派发，不限制手动下达次数。"
            placeholder="选填"
            onChange={(event) => setCount(event.target.value)}
          />
          {!validCount && (
            <p role="alert" className="text-destructive text-sm">
              请填写 0 至 9007199254740991 的整数。
            </p>
          )}
        </div>
        <div className="grid min-w-0 gap-1.5">
          <span className="text-sm leading-none font-medium">派单状态</span>
          <Picker
            label="派单状态"
            options={planStates}
            value={String(enabled)}
            change={(value) => setEnabled(value === "true")}
          />
        </div>
      </div>
      <div ref={references} className="space-y-2">
        <h3 className="font-medium">
          引用标准（必选） · {bindings.length} / 12{" "}
          <RowInfo label="计划执行数与标准引用" icon={<Info aria-hidden />}>
            <p>每周期计划数仅供核对，不自动派单，不限制手动下达次数。</p>
            新任务按引用顺序生成项目。仅可新增本站可引用且有项目的标准。
            {plan && "已有引用保留原版本，更新需在方案详情中单独确认。"}
          </RowInfo>
        </h3>
        {standards.map((ref, index) => {
          const latest = catalog.items.find((row) => row.id === ref.id);
          const stopped = impact?.stoppedReferences?.find(
            (row) => row.id === ref.id && row.version === ref.version && row.currentBinding,
          );
          return (
            <div
              key={ref.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
                <div>
                  {index + 1}. {ref.name} · V{ref.version}
                </div>
                <div className="text-muted-foreground text-xs">
                  {ref.id} · {ref.deviceType} · {ref.items.length} 项
                </div>
              </div>
              {stopped || latest?.referenceStopped ? (
                <p className="text-sm">
                  V{stopped?.stoppedVersion ?? latest?.version} 已停止新引用，{enabled ? "启用后仍沿用" : "保留"} V
                  {ref.version}。
                </p>
              ) : (
                latest &&
                latest.version > ref.version && (
                  <span className="text-muted-foreground text-xs">
                    最新 V{latest.version}
                    {!latest.itemCount && " · 暂无项目"}
                  </span>
                )
              )}
              <OrderButtons
                label={`第 ${index + 1} 条引用 · ${ref.name}`}
                removeHint={stopped || latest?.referenceStopped ? "保存后无法重新引用此标准。" : undefined}
                rows={standards}
                index={index}
                update={setStandards}
              />
              <details className="min-w-0 basis-full">
                <summary className="text-primary w-fit cursor-pointer text-sm">预览巡视项目</summary>
                <Items standard={ref} />
              </details>
            </div>
          );
        })}
        {!busy &&
          bindings.length < 12 &&
          restore.map((original) => (
            <Button
              key={original.id}
              data-restore-standard=""
              type="button"
              variant="outline"
              size="sm"
              className="h-auto max-w-full wrap-anywhere whitespace-normal"
              onClick={() => setStandards([...standards, original])}
            >
              恢复原绑定 · {original.name} · {original.id} · V{original.version}
            </Button>
          ))}
        {busy ? (
          <p role="status" className="text-muted-foreground text-sm">
            正在读取巡视项目…
          </p>
        ) : (
          bindings.length < 12 &&
          candidates.length > 0 && (
            <Picker
              label="添加标准"
              value="add"
              options={{
                add: "选择要添加的标准",
                ...Object.fromEntries(
                  candidates.map((row) => [row.id, `${row.name} · ${row.id} · V${row.version} · ${row.itemCount} 项`]),
                ),
              }}
              change={addStandard}
            />
          )
        )}
        <Failure failure={failure} onRefresh={actions.reload} />
        {!bindings.length && !busy && !failure && !candidates.length && !restore.length && (
          <p className="text-sm">本站暂无可引用的标准，请先为可用标准添加巡视项目。</p>
        )}
      </div>
      {plan && proposal && changed && validCount && (
        <section className="space-y-2">
          <h3 className="font-medium">保存前核对</h3>
          {restore.some((ref) => catalog.items.some((row) => row.id === ref.id && row.referenceStopped)) && (
            <p className="text-sm">已移除停止新引用的标准。保存后无法重新添加，如需沿用请先恢复原绑定。</p>
          )}
          <PlanDiff before={plan} after={proposal} names={names} />
        </section>
      )}
    </SaveDialog>
  );
}

function LoadPlanEditor({ id, ...actions }: EditorActions & { id?: string }) {
  const { station, role } = useStation();
  const catalog = useResource<Catalog>(role, stationPath(station.id, "standards"));
  const detail = useResource<PlanImpact>(
    role,
    id ? stationPath(station.id, `standards/plans/${encodeURIComponent(id)}/impact`) : null,
  );
  const data = catalog.data;
  let error = catalog.error ?? detail.error;
  if (data) {
    if (
      data.stationId !== station.id ||
      data.items.some((row) => row.stationId !== station.id) ||
      data.plans.some((row) => row.stationId !== station.id)
    ) {
      error = "方案或标准与当前站点不匹配，请重新加载。";
    } else if (!id) {
      return <PlanEditor catalog={data} {...actions} />;
    } else if (detail.data) {
      const listed = data.plans.find((row) => row.id === id);
      const problem = listed ? configurationProblem(listed, detail.data.plan) : "本站方案目录已变化，请重新加载。";
      if (!problem) return <PlanEditor catalog={data} impact={detail.data} {...actions} />;
      error = problem;
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) actions.close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{id ? "配置巡检方案" : "新建巡检方案"}</DialogTitle>
          <DialogDescription>{station.name} · 读取方案和最新标准</DialogDescription>
        </DialogHeader>
        <Pending
          error={error}
          reload={() => {
            catalog.reload();
            detail.reload();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

const CreateButton = createContext<RefObject<HTMLButtonElement | null> | null>(null);

// 目录重读会更换整批按钮。只在当前列表内共享新建入口，关闭时再取新节点。
export function PlanActionScope({ children }: { children: ReactNode }) {
  const createButton = useRef<HTMLButtonElement>(null);
  return <CreateButton value={createButton}>{children}</CreateButton>;
}

export function planReturnFocus(trigger: HTMLButtonElement, createButton: RefObject<HTMLButtonElement | null> | null) {
  return (event: Event) => restoreButtonFocus(trigger.isConnected ? trigger : (createButton?.current ?? null), event);
}

export function PlanAction({
  id,
  saved,
  reload,
  secondary,
}: Omit<EditorActions, "close" | "returnFocus"> & { id?: string; secondary?: boolean }) {
  const { station, role } = useStation();
  const createButton = useContext(CreateButton);
  // 加载窗会被编辑窗替换，保留最初的入口。
  const [trigger, setTrigger] = useState<HTMLButtonElement>();
  if (role !== "operator") return null;
  const close = () => setTrigger(undefined);
  return (
    <>
      {id ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-primary px-2"
          aria-label={`配置巡检方案 · ${id}`}
          onClick={(event) => setTrigger(event.currentTarget)}
        >
          配置
        </Button>
      ) : (
        <Button
          ref={createButton}
          type="button"
          variant={secondary ? "outline" : "default"}
          onClick={(event) => setTrigger(event.currentTarget)}
        >
          <Plus />
          新建巡检方案
        </Button>
      )}
      {trigger && (
        <LoadPlanEditor
          key={station.id}
          returnFocus={planReturnFocus(trigger, createButton)}
          id={id}
          close={close}
          reload={() => {
            close();
            reload();
          }}
          saved={(record) => {
            close();
            saved(record);
          }}
        />
      )}
    </>
  );
}
