import type { Ref } from "react";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { statusNames } from "@/lib/power";

import { type Choices, type Preview, type Project, stationLimit } from "./cross-dispatch";
import { datesFor, instruction, type ProductionTask } from "./production";
import { ScheduleFields } from "./schedule-fields";

export function ProjectFields({
  projects,
  project,
  select,
  disabled,
  stationLabel,
  expanded = false,
  toggle,
  toggleRef,
  checked = false,
  onAll,
}: {
  projects: Project[];
  project?: Project;
  select: (id: string) => void;
  disabled: boolean;
  stationLabel?: string;
  expanded?: boolean;
  toggle?: () => void;
  toggleRef?: Ref<HTMLInputElement>;
  checked?: boolean;
  onAll?: (checked: boolean) => void;
}) {
  const label = project ? `${project.name} · ${project.id}` : (stationLabel ?? "请选择项目部");
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-x-5 gap-y-2">
      <div className="min-w-0 flex-[1_1_18rem] space-y-2">
        <div className="font-medium">项目部（必填）</div>
        <Select required value={project?.id ?? ""} onValueChange={select} disabled={disabled}>
          <SelectTrigger
            id={toggle ? "dispatch-project" : undefined}
            aria-label="项目部"
            className="w-full min-w-0 text-left wrap-anywhere whitespace-normal data-[size=default]:h-auto data-[size=default]:min-h-8 *:data-[slot=select-value]:line-clamp-none"
          >
            <SelectValue placeholder={label}>
              <span className="min-w-0 wrap-anywhere">{label}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[min(30rem,calc(100vw-2rem))]">
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id} className="[overflow-wrap:anywhere] whitespace-normal">
                {p.name} · {p.id}（{p.sites.length} 站）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label className="flex min-h-9 items-center gap-2">
        <input
          type="checkbox"
          className="accent-primary size-4 shrink-0"
          checked={checked}
          disabled={disabled || !onAll}
          onChange={(e) => onAll?.(e.target.checked)}
        />
        {toggle ? "全选" : "全选可下达站"}
      </label>
      {toggle && (
        <label className="flex min-h-9 items-center gap-2">
          <input
            ref={toggleRef}
            type="checkbox"
            className="accent-primary size-4 shrink-0"
            checked={expanded}
            disabled={disabled}
            onChange={toggle}
          />
          电站任务
        </label>
      )}
    </div>
  );
}

export function stationSelection(project: Project, choices: Choices, month: string) {
  const ready = project.sites.filter((site) => site.plans.length);
  const blank = { ...datesFor(month), planId: "" };
  const checked = ready.length > 0 && ready.every((site) => choices.has(site.stationId));
  function toggleAll(select: boolean): Choices {
    if (!select) return new Map();
    return new Map(ready.map(({ stationId }) => [stationId, choices.get(stationId) ?? blank]));
  }
  return {
    blank,
    checked,
    count: ready.length,
    toggleAll: ready.length > 0 && ready.length <= stationLimit ? toggleAll : undefined,
  };
}

export function CrossSites({
  projects,
  project,
  select,
  month,
  choices,
  change,
  disabled,
  collapse,
}: {
  projects: Project[];
  project: Project;
  select: (id: string) => void;
  month: string;
  choices: Choices;
  change: (next: Choices) => void;
  collapse?: () => void;
  disabled: boolean;
}) {
  const { blank, checked, count, toggleAll } = stationSelection(project, choices, month);
  const limit = choices.size >= stationLimit;
  return (
    <>
      <div className="min-w-0 space-y-2">
        <ProjectFields
          expanded
          project={project}
          projects={projects}
          select={select}
          disabled={disabled}
          toggle={collapse}
          checked={checked}
          onAll={toggleAll && ((selectAll) => change(toggleAll(selectAll)))}
        />
        <p className="text-muted-foreground text-sm" role="status">
          已选 {choices.size} / {count} 个可下达站
        </p>
        {count > stationLimit && (
          <p className="text-muted-foreground text-sm">可下达站超过 {stationLimit} 个，请逐站勾选并分批下达。</p>
        )}
      </div>
      {project.sites.map((site) => {
        const id = site.stationId;
        const choice = choices.get(id);
        const plan = site.plans.find((p) => p.id === choice?.planId);
        return (
          <section key={id} aria-label={site.name} className="min-w-0 space-y-3 rounded-lg border p-3">
            <label className="flex items-start gap-2 font-medium">
              <input
                type="checkbox"
                className="accent-primary mt-0.5 size-4 shrink-0"
                checked={!!choice}
                disabled={disabled || !site.plans.length || (!choice && limit)}
                onChange={(e) => {
                  const next = new Map(choices);
                  if (e.target.checked) next.set(id, blank);
                  else next.delete(id);
                  change(next);
                }}
              />
              <span className="min-w-0">
                {site.name} <span className="text-muted-foreground text-xs font-normal">· {id}</span>
              </span>
            </label>
            {!site.plans.length && <p className="text-muted-foreground text-sm">本站暂无生产方案，无法下达。</p>}
            {choice && (
              <>
                <Select
                  value={choice.planId}
                  disabled={disabled}
                  onValueChange={(planId) => change(new Map(choices).set(id, { ...choice, planId }))}
                >
                  <SelectTrigger
                    aria-label={`${site.name} · ${id} 的生产方案`}
                    className="w-full min-w-0 text-left wrap-anywhere whitespace-normal data-[size=default]:h-auto data-[size=default]:min-h-8 *:data-[slot=select-value]:line-clamp-none"
                  >
                    <SelectValue placeholder="选择本站生产方案">
                      {plan && (
                        <span className="min-w-0 wrap-anywhere">
                          {plan.name} · V{plan.version}
                        </span>
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent position="popper" className="max-w-[min(30rem,calc(100vw-2rem))]">
                    {site.plans.map((p) => (
                      <SelectItem key={p.id} value={p.id} className="[overflow-wrap:anywhere] whitespace-normal">
                        {p.name} · V{p.version} · {p.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {plan && (
                  <p className="text-muted-foreground text-sm">
                    {plan.title} · {plan.id} · {plan.cycle}
                  </p>
                )}
                <ScheduleFields
                  work={!!collapse}
                  disabled={disabled}
                  months={plan?.months}
                  value={choice}
                  change={(dates) => change(new Map(choices).set(id, { ...choice, ...dates }))}
                />
              </>
            )}
          </section>
        );
      })}
    </>
  );
}

export function CrossReview({ preview, tasks }: { preview: Preview; tasks?: ProductionTask[] }) {
  return (
    <>
      <p className="font-medium">
        {preview.entries[0].site.project} · {preview.projectId} · {preview.entries.length} 站
      </p>
      {preview.entries.map(({ site, plan, item }, index) => {
        const task = tasks?.[index];
        return (
          <section key={site.stationId} aria-label={site.name} className="min-w-0 space-y-1 rounded-lg border p-3">
            <h3 className="font-medium">
              {index + 1}. {site.name} · {site.stationId}
            </h3>
            {task && (
              <div className="bg-muted my-2 rounded-md p-2">
                <p>
                  工单 <span className="font-mono text-xs select-all">{task.id}</span> · 下达 V1
                </p>
                <p>
                  当前 V{task.version} · {statusNames[task.status]}
                </p>
                {(task.startDate !== item.startDate || task.endDate !== item.endDate) && (
                  <p>
                    已改期至 {task.startDate} 至 {task.endDate}
                  </p>
                )}
              </div>
            )}
            <p>
              {plan.name} · {plan.id} · 方案 V{plan.version}
            </p>
            <p>
              下达计划 {item.startDate} 至 {item.endDate}
            </p>
            {!task && (
              <>
                <p>
                  {plan.title} · {plan.category} · {plan.cycle}
                </p>
                {plan.description && <p className="text-muted-foreground whitespace-pre-wrap">{plan.description}</p>}
                <ol className="text-muted-foreground mt-2 list-decimal space-y-1 pl-5 text-sm">
                  {plan.items.map((i) => (
                    <li key={i.id}>
                      {i.label} · {instruction(i)}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>
        );
      })}
    </>
  );
}
