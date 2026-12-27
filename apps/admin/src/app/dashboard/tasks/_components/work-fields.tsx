import { type ReactNode, useState } from "react";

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
import { statusNames } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../../_components/scope";
import type { PlannedTask } from "../../plans/plan-dates";
import { type CheckItem, inputTypes } from "../../standards/shared";
import { answerText, type checkItems } from "./answers";
import { latestRecord, recordedPhotos } from "./inspection-record";
import { PhotoGallery } from "./photo-gallery";
import { startYear } from "./plan-period";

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
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <DialogContent
        className="max-h-[93dvh] grid-cols-1 overflow-y-auto sm:max-w-[min(90vw,76rem)]"
        showCloseButton={!locked}
        onCloseAutoFocus={(event) => {
          if (trigger?.isConnected) {
            event.preventDefault();
            trigger.focus();
          }
        }}
      >
        <DialogHeader className="pr-7">
          <DialogTitle>{title}</DialogTitle>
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
    ["年度", startYear(task)],
    ["工作计划", task.workPlan],
    ["工作任务", task.title],
    ["计划开始时间", task.plannedDate],
    ["计划结束时间", task.plannedEndDate ?? task.plannedDate],
    ["实际开始时间", record?.start?.replace("T", " ")],
    ["实际结束时间", record?.end?.replace("T", " ")],
    ["任务状态", statusNames[task.status]],
    ["执行周期", task.cycle],
    ["巡检方案", task.planId + (task.planVersion ? ` · V${task.planVersion}` : "")],
  ];
  return (
    <section className="space-y-3">
      <h3 className="panel-title">任务详情</h3>
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(([name, value]) => (
          <div key={name} className="min-w-0 wrap-anywhere">
            <dt className="text-muted-foreground text-xs">{name}</dt>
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
  deviceType?: string;
  items: CheckItem[];
};
type Inspection = ReturnType<typeof checkItems>;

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
  const [index, select] = useState(0);
  const [target, setTarget] = useState("");
  const selected = standards[index];
  const submission = task?.history?.findLast((entry) => entry.action === "submit");
  const rows = inspection?.groups[index]?.rows;
  if (!selected) return null;
  const visible = selected.items
    .map((item, i) => ({ item, row: rows?.[i] }))
    .filter(({ item }) => !review || item.target === target);
  const showName = !visible.length || visible.some(({ item }) => item.name?.trim());
  return (
    <section className="min-w-0 space-y-3">
      <h3 className="panel-title">{review ? "任务执行记录" : "巡检标准项目"}</h3>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(15rem,32%)_minmax(0,1fr)]">
        <div className="max-h-[44dvh] overflow-auto rounded-md border">
          <table className="data-table" aria-label="巡检标准">
            <thead>
              <tr>
                <th>巡检标准</th>
                {inspection ? (
                  <th>已填 / 总项</th>
                ) : (
                  <>
                    <th>巡检类型</th>
                    <th>设备类型</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {standards.map((s, i) => (
                <tr key={s.id} className={i === index ? "bg-muted/60" : undefined}>
                  <td className="min-w-32 whitespace-normal">
                    {review ? (
                      <details>
                        <summary className="cursor-pointer wrap-anywhere">
                          {s.name} · V{s.version}
                        </summary>
                        <div className="grid gap-1 pt-1">
                          {[...new Set(s.items.map((item) => item.target))].map((value) => (
                            <button
                              key={value}
                              type="button"
                              className="hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary rounded px-2 py-1.5 text-left text-xs wrap-anywhere"
                              aria-pressed={i === index && value === target}
                              onClick={() => {
                                select(i);
                                setTarget(value);
                              }}
                            >
                              {value}
                            </button>
                          ))}
                        </div>
                      </details>
                    ) : (
                      <button
                        type="button"
                        aria-pressed={i === index}
                        className="text-left wrap-anywhere text-(--series-primary) hover:underline"
                        onClick={() => {
                          select(i);
                          setTarget("");
                        }}
                      >
                        {i + 1}. {s.name} · V{s.version}
                      </button>
                    )}
                  </td>
                  {inspection ? (
                    <td>
                      {inspection.groups[i].complete} / {s.items.length}
                    </td>
                  ) : (
                    <>
                      <td>{s.inspectionType}</td>
                      <td>{s.deviceType}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="min-w-0 space-y-2">
          {review && (
            <p role="status" className="text-muted-foreground text-xs wrap-anywhere">
              {target ? `${selected.name} · ${target}` : "展开巡检标准并选择巡视对象，查看填报结果。"}
            </p>
          )}
          <div key={JSON.stringify([index, target])} className="max-h-[54dvh] overflow-auto rounded-md border">
            <table className="data-table" aria-label={`${selected.name}巡视项目`}>
              <thead>
                <tr>
                  <th>巡视对象</th>
                  {showName && <th>巡视项目</th>}
                  <th>巡视标准</th>
                  {!review && (
                    <>
                      <th>巡视方法</th>
                      <th>填报类型</th>
                      <th>填写示例</th>
                    </>
                  )}
                  {review && <th>填报结果</th>}
                </tr>
              </thead>
              <tbody>
                {visible.map(({ item, row }, i) => (
                  <tr key={row?.item.id ?? i} className="[&_td]:wrap-anywhere [&_td]:whitespace-pre-wrap">
                    <td className="min-w-24">{item.target}</td>
                    {showName && <td className="min-w-24">{item.name}</td>}
                    <td className="min-w-36">{item.standard}</td>
                    {!review && (
                      <>
                        <td className="min-w-20">{item.method}</td>
                        <td className="min-w-24">
                          {inputTypes[item.inputType]}
                          {item.options.length > 0 && (
                            <div className="text-muted-foreground text-xs">{item.options.join("、")}</div>
                          )}
                        </td>
                        <td className="min-w-24">{item.example || "—"}</td>
                      </>
                    )}
                    {review && (
                      <td className="min-w-24">
                        {answerText(row?.value)}
                        {task && row && <ResultPhotos task={task} itemId={row.item.id} entry={submission} />}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function ResultPhotos({
  task,
  itemId,
  entry,
}: {
  task: PlannedTask;
  itemId: string;
  entry?: PlannedTask["history"][number];
}) {
  const photos = recordedPhotos(entry, itemId);
  if (!photos.length) return null;
  return <PhotoGallery taskId={task.id} task={task} photos={photos} origin="本项填报" />;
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
    version: standard.standardVersion,
    items: rows.map(({ item }) => item),
  }));
  return <StandardTable standards={standards} inspection={inspection} review={review} task={task} />;
}
