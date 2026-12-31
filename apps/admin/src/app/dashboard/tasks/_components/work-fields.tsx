import { createContext, type ReactNode, useContext, useRef, useState } from "react";

import { cn } from "cn";
import { ChevronRight, Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type InspectionItem, type InspectionObject, type Task, timestamp } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { RowInfo } from "../../organization/list-tools";
import type { PlannedTask } from "../../plans/plan-dates";
import { type CheckItem, objectKey, objectLabel } from "../../standards/shared";
import { ProjectGrid } from "../../standards/standard-tables";
import { answerText, answerValues, type checkItems } from "./answers";
import { completionKey, completionText, completionValues, latestRecord, recordedPhotos } from "./inspection-record";
import { PhotoGallery } from "./photo-gallery";
import { startYear } from "./plan-period";
import { workStatus, workTitle } from "./work-task";

export function StationField() {
  const { station, stations, changeNotice, update } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  return (
    <label className="text-muted-foreground grid min-w-0 flex-1 basis-44 gap-1 text-xs">
      电站名称
      <select
        aria-label="电站名称"
        title={changeNotice ?? "切换工作台电站"}
        className="bg-background text-foreground h-9 max-w-full min-w-0 rounded-md border px-2 text-sm"
        value={station.id}
        disabled={!!changeNotice || sites.length < 2}
        onChange={(event) => {
          const stationId = event.currentTarget.value;
          if (!changeNotice && selectable(stationId)) update({ stationId });
        }}
      >
        {sites.map((site) => (
          <option key={site.id} value={site.id} disabled={!selectable(site.id)}>
            {label(site)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function WorkDialog({
  title,
  description,
  close,
  locked,
  trigger,
  children,
}: {
  title: string;
  description: string;
  close: () => void;
  locked?: boolean;
  trigger: HTMLElement | null;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <DialogContent
        className="@container max-h-[93dvh] overflow-y-auto wrap-anywhere sm:max-w-[min(90vw,76rem)]"
        showCloseButton={!locked}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
            {title}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={locked}>
              关闭
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TaskFacts({ task, stationName }: { task: PlannedTask; stationName: string }) {
  const record = latestRecord(task);
  const fields = [
    ["电站名称", stationName],
    ["年度", task.workYear ?? (task.plannedDate ? `${startYear(task)}（计划开始年）` : "")],
    ["工作计划", task.workPlan],
    ["工作任务", workTitle(task)],
    ["计划开始时间", task.plannedDate],
    ["计划结束时间", task.plannedEndDate ?? task.plannedDate],
    ["实际开始时间", record?.start?.replace("T", " ")],
    ["实际结束时间", record?.end?.replace("T", " ")],
    ["任务状态", workStatus(task)],
    ["执行周期", task.cycle],
    [
      "巡检方案",
      task.planId + (task.planVersion ? ` · V${task.planVersion}` : ""),
      "col-span-full break-all @3xl:col-span-2",
    ],
  ];
  return (
    <section className="@container space-y-3">
      <h3 className="panel-title">任务详情</h3>
      <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-sm @lg:grid-cols-2 @3xl:grid-cols-3">
        {fields.map(([name, value, layout]) => (
          <div key={name} className={cn("min-w-0 wrap-anywhere", layout)}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="mt-1 whitespace-pre-wrap">{value?.trim() || "未记录"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Section = {
  id: string;
  name: string;
  version: number;
  inspectionType?: string;
  inspectionAreas?: string[];
  deviceType?: string;
  items: CheckItem[];
};
type Inspection = ReturnType<typeof checkItems>;

type Group = Inspection["groups"][number];
export type InspectionPosition = { index: number; child?: string };

export const InspectionPositions = createContext<WeakMap<Task, InspectionPosition> | null>(null);

function scopeLabel(section: Section) {
  return (section.inspectionType === "区域" ? section.inspectionAreas?.join("、") : section.deviceType) ?? "—";
}

function ScopeCells({ section, verified }: { section: Section; verified: boolean }) {
  const registered = section.inspectionType?.trim();
  const deviceType = section.deviceType?.trim();
  const areas = section.inspectionAreas?.join("、");
  const owners = section.items.flatMap((item) => item.inspectionObject ?? []);
  const area = registered === "区域" || !!areas || owners.some((owner) => owner.kind === "area");
  const device = registered === "设备" || owners.some((owner) => owner.kind === "device");

  // 区域标准也必填设备类型。仅完整的非区域标准能按适用设备类型分类，不据此给巡视项目分配设备。
  let kind: "区域" | "设备" | undefined;
  if (area && !device) kind = "区域";
  if (!area && (device || (verified && registered && deviceType))) kind = "设备";
  let label = area ? areas : deviceType;
  if (kind === "设备" && deviceType) label = `${deviceType}（设备类型）`;
  if (kind && !label) label = [...new Set(owners.map((owner) => owner.name))].join("、");

  return (
    <>
      <td className="min-w-20 wrap-anywhere whitespace-normal">
        {kind ?? "—"}
        {registered && registered !== kind && (
          <div className="text-muted-foreground mt-1 text-xs">原登记 · {registered}</div>
        )}
      </td>
      <td className="min-w-24 wrap-anywhere whitespace-normal">{label || "—"}</td>
    </>
  );
}

// 未分配的旧项仍可按巡视对象查阅，不用标准的区域列表推断归属。
function childKey(item: InspectionItem) {
  return objectKey(item.inspectionObject) || `target:${item.target}`;
}

export function reviewChildren(group: Group) {
  const children = new Map<string, { label: string; item: InspectionItem; filled: number; total: number }>();
  for (const { item, error } of group.rows) {
    const key = childKey(item);
    const label = item.inspectionObject ? objectLabel(item.inspectionObject) : `未归属 · ${item.target}`;
    const child = children.get(key) ?? { label, item, filled: 0, total: 0 };
    child.total++;
    if (!error) child.filled++;
    children.set(key, child);
  }
  return children;
}

function ReviewBranch({
  section,
  group,
  childrenByKey,
  completion,
  selected,
  select,
}: {
  section: Section;
  group: Group;
  childrenByKey: ReturnType<typeof reviewChildren>;
  completion?: ReadonlyMap<string, boolean>;
  selected?: string;
  select: (key: string) => void;
}) {
  const [open, setOpen] = useState(!!selected);
  return (
    <tbody>
      <tr className={selected ? "bg-muted/60" : undefined}>
        <td colSpan={completion ? 2 : 1} className="min-w-36 wrap-anywhere whitespace-normal">
          <button
            type="button"
            aria-expanded={open}
            className="w-full text-left font-medium"
            onClick={() => setOpen(!open)}
          >
            <ChevronRight aria-hidden="true" className={open ? "mr-1 inline size-4 rotate-90" : "mr-1 inline size-4"} />
            {section.name} · V{section.version}
          </button>
          {section.inspectionAreas?.length ? (
            <details className="text-muted-foreground mt-1 text-xs">
              <summary className="cursor-pointer">标准范围 · {section.inspectionAreas.length} 个区域</summary>
              {scopeLabel(section)}
            </details>
          ) : (
            <div className="text-muted-foreground mt-1 text-xs">
              {section.inspectionType ?? "—"} · {scopeLabel(section)}
            </div>
          )}
        </td>
        <td>
          {group.complete} / {group.rows.length}
        </td>
      </tr>
      {open &&
        Array.from(childrenByKey, ([key, child]) => (
          <tr key={key} className={selected === key ? "bg-primary/10 text-primary" : undefined}>
            <td className="wrap-anywhere whitespace-normal">
              <button
                type="button"
                aria-pressed={selected === key}
                className="hover:text-primary w-full py-1 pl-3 text-left"
                onClick={() => select(key)}
              >
                {child.label}
              </button>
            </td>
            {completion && (
              <td className="text-xs">{completionKey(child.item) && completionText(completion.get(child.item.id))}</td>
            )}
            <td className="text-xs tabular-nums">
              {child.filled === child.total ? "已填齐" : "未填齐"}
              <span className="block">
                {child.filled} / {child.total}
              </span>
            </td>
          </tr>
        ))}
    </tbody>
  );
}

export function StandardTable({
  standards,
  inspection,
  review = false,
  task,
}: {
  standards: Section[];
  inspection?: Inspection;
  review?: boolean;
  task?: PlannedTask;
}) {
  const positions = useContext(InspectionPositions);
  const [position, setPosition] = useState<InspectionPosition>(() => (task && positions?.get(task)) ?? { index: 0 });
  const { index, child } = position;
  const selected = standards[index];
  if (!selected) return null;
  const branches = review && inspection ? inspection.groups.map(reviewChildren) : undefined;
  const active = child && branches ? branches[index].get(child) : undefined;
  const completion =
    task && branches && inspection?.groups.some((group) => group.rows.some(({ item }) => completionKey(item)))
      ? completionValues(latestRecord(task))
      : undefined;
  function select(next: InspectionPosition) {
    if (task) positions?.set(task, next);
    setPosition(next);
  }
  return (
    <section className="min-w-0 space-y-3">
      <h3 className="panel-title">
        {review ? "任务执行记录" : "巡检标准项目"}
        {review && (
          <RowInfo label="填报情况" icon={<Info aria-hidden />}>
            {completion && "子对象状态由填报者登记。"}填报数只统计答案，不代表现场完成或审核通过。
          </RowInfo>
        )}
      </h3>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(15rem,32%)_minmax(0,1fr)]">
        <div className="max-h-[44dvh] overflow-auto rounded-md border">
          <table className="data-table" aria-label="巡检标准">
            {branches && inspection ? (
              <>
                <thead>
                  <tr>
                    <th>巡检标准 / 子对象</th>
                    {completion && <th>子对象状态</th>}
                    <th>填报情况</th>
                  </tr>
                </thead>
                {standards.map((s, i) => (
                  <ReviewBranch
                    key={JSON.stringify([s.id, s.version])}
                    section={s}
                    group={inspection.groups[i]}
                    childrenByKey={branches[i]}
                    completion={completion}
                    selected={index === i ? child : undefined}
                    select={(value) => select({ index: i, child: value })}
                  />
                ))}
              </>
            ) : (
              <>
                <thead>
                  <tr>
                    <th>巡检标准</th>
                    <th>巡检类型</th>
                    <th>设备/区域</th>
                    {inspection && <th>已填 / 总项</th>}
                  </tr>
                </thead>
                <tbody>
                  {standards.map((s, i) => (
                    <tr key={JSON.stringify([s.id, s.version])} className={i === index ? "bg-muted/60" : undefined}>
                      <td className="min-w-32 whitespace-normal">
                        <button
                          type="button"
                          aria-pressed={i === index}
                          className="text-left wrap-anywhere text-(--series-primary) hover:underline"
                          onClick={() => select({ index: i })}
                        >
                          {i + 1}. {s.name} · V{s.version}
                        </button>
                      </td>
                      <ScopeCells section={s} verified={!inspection || (!!task && !task.itemsUnverified)} />
                      {inspection && (
                        <td>
                          {inspection.groups[i].complete} / {s.items.length}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </>
            )}
          </table>
        </div>
        <div className="min-w-0 space-y-2">
          {review && active && (
            <p role="status" className="text-muted-foreground text-sm wrap-anywhere">
              {`${selected.name} · V${selected.version} · ${active.label}`}
              {completion &&
                completionKey(active.item) &&
                ` · 子对象状态：${completionText(completion.get(active.item.id))}`}
            </p>
          )}
          <div key={JSON.stringify([index, child])} className="max-h-[54dvh] overflow-auto rounded-md border">
            {review && inspection ? (
              <InspectionResults
                group={inspection.groups[index]}
                target={active?.item.target}
                owner={active?.item.inspectionObject}
                task={task}
              />
            ) : (
              <ProjectGrid
                label={`${selected.name}巡视项目`}
                rows={selected.items.map((item) => ({ item }))}
                numberByTarget={!inspection}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function InspectionResults({
  group,
  target,
  owner,
  task,
}: {
  group: Group;
  target?: string;
  owner?: InspectionObject;
  task?: PlannedTask;
}) {
  const key = objectKey(owner) || (target ? `target:${target}` : "");
  const rows = group.rows.filter(({ item }) => childKey(item) === key);
  const submissions =
    task?.history.flatMap((entry, index) => (entry.action === "submit" ? [{ entry, version: index + 1 }] : [])) ?? [];
  const last = submissions.at(-1);
  return (
    <>
      <ResultGrid rows={rows} label={`${group.standard.standardName}巡视项目`} task={task} submission={last?.entry} />
      {task &&
        rows.length > 0 &&
        submissions
          .slice(0, -1)
          .map(({ entry, version }) => (
            <PastResults key={version} version={version} task={task} submission={entry} rows={rows} />
          ))}
    </>
  );
}

type ResultProps = {
  rows: Group["rows"];
  task?: PlannedTask;
  submission?: Task["history"][number];
};

function PastResults({ version, task, submission, rows }: Required<ResultProps> & { version: number }) {
  const [open, setOpen] = useState(false);
  const values = open && submission.answers && answerValues(submission.answers);
  const label = `本对象历史填报 · V${version}`;
  return (
    <details className="border-t p-3 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-(--series-primary)">
        {label} · {timestamp(submission.at)}
        {completionKey(rows[0].item) &&
          ` · 子对象状态：${completionText(completionValues(submission.inspectionRecord).get(rows[0].item.id))}`}
      </summary>
      {open &&
        (values ? (
          <ResultGrid
            label={label}
            task={task}
            submission={submission}
            rows={rows.map((row) => ({ ...row, value: values.get(row.item.id) }))}
          />
        ) : (
          <p>本次未记录逐项答案。</p>
        ))}
    </details>
  );
}

function ResultGrid({ rows, task, submission, label }: ResultProps & { label: string }) {
  return (
    <ProjectGrid
      label={label}
      rows={rows}
      result={({ item, value }) => {
        const photos = recordedPhotos(submission, item.id);
        return (
          <>
            {answerText(value)}
            {task && photos.length > 0 && <PhotoGallery taskId={task.id} task={task} photos={photos} origin={label} />}
          </>
        );
      }}
    />
  );
}

export function TaskItems({
  inspection,
  review,
  task,
}: {
  inspection: Inspection;
  review: boolean;
  task?: PlannedTask;
}) {
  const standards = inspection.groups.map(({ standard, rows }) => ({
    id: standard.standardId,
    name: standard.standardName,
    inspectionType: standard.inspectionType,
    deviceType: standard.deviceType,
    inspectionAreas: standard.inspectionAreas,
    version: standard.standardVersion,
    items: rows.map(({ item }) => item),
  }));
  return <StandardTable standards={standards} inspection={inspection} review={review} task={task} />;
}
