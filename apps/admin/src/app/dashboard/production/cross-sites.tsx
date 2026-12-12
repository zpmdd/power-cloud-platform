import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { statusNames } from "@/lib/power";

import { type Choices, type Preview, type Project, stationLimit } from "./cross-dispatch";
import { datesFor, instruction, type ProductionTask } from "./production";
import { ScheduleFields } from "./schedule-fields";

export function CrossSites({
  projects,
  project,
  select,
  month,
  choices,
  change,
  disabled,
}: {
  projects: Project[];
  project: Project;
  select: (id: string) => void;
  month: string;
  choices: Choices;
  change: (next: Choices) => void;
  disabled: boolean;
}) {
  const ready = project.sites.filter((s) => s.plans.length);
  const blank = { ...datesFor(month), planId: "" };
  const all = ready.length > 0 && ready.length === choices.size;
  const limit = choices.size >= stationLimit;
  return (
    <>
      <div className="min-w-0 space-y-2">
        <div className="font-medium">项目部</div>
        <Select value={project.id} onValueChange={select} disabled={disabled}>
          <SelectTrigger
            aria-label="项目部"
            title={`${project.name} · ${project.id}`}
            className="w-full max-w-full min-w-0"
          >
            <SelectValue>
              <span className="min-w-0 truncate">
                {project.name} · {project.id}
              </span>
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              className="accent-primary size-4 shrink-0"
              checked={all}
              disabled={disabled || !ready.length || ready.length > stationLimit}
              onChange={(e) =>
                change(
                  e.target.checked
                    ? new Map(ready.map((s) => [s.stationId, choices.get(s.stationId) ?? blank]))
                    : new Map(),
                )
              }
            />
            全选可下达站
          </label>
          <span className="text-muted-foreground text-xs" role="status">
            已选 {choices.size} / {ready.length} 站
          </span>
        </div>
        {ready.length > stationLimit && (
          <p className="text-muted-foreground text-xs">可下达站超过 {stationLimit} 个，请逐站勾选并分批下达。</p>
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
            {!site.plans.length && <p className="text-muted-foreground text-xs">本站暂无生产方案，无法下达。</p>}
            {choice && (
              <>
                <Select
                  value={choice.planId}
                  disabled={disabled}
                  onValueChange={(planId) => change(new Map(choices).set(id, { ...choice, planId }))}
                >
                  <SelectTrigger aria-label={`${site.name} · ${id} 的生产方案`} className="w-full max-w-full min-w-0">
                    <SelectValue placeholder="选择本站生产方案">
                      {plan && (
                        <span className="min-w-0 truncate">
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
                  <p className="text-muted-foreground text-xs">
                    {plan.title} · {plan.id} · V{plan.version} · {plan.cycle}
                  </p>
                )}
                <ScheduleFields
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
                <ol className="text-muted-foreground mt-2 list-decimal space-y-1 pl-5 text-xs">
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
