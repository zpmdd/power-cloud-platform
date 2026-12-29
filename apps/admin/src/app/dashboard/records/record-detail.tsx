import { useState } from "react";

import { type Answer, type InspectionItem, number, type PhotoRef, roles, timestamp } from "@/lib/power";

import { CorrectionValues } from "../defects/defect-timeline";
import { elapsedText, levels, timeText } from "../defects/defects";
import { SurveyEvidence } from "../defects/survey-evidence";
import { WithdrawnRecord } from "../defects/withdrawal-record";
import { InspectionTimeline } from "../inspections/history";
import { inspectionTime } from "../inspections/inspection";
import { type Item, productionStatus, projectName, type Results, taskIssues } from "../production/production";
import { maxPhotoBytes, maxPhotos, supportedImage } from "../tasks/_components/photo-files";
import { PhotoGallery } from "../tasks/_components/photo-gallery";
import { hasTaskHistory, hasWithdrawal, taskEventNote } from "../tasks/_components/task-history";
import { DefectAttributes, DefectTimes } from "./defect-summary";
import { names, type RecordDetail, savedInspectionPlan, savedText } from "./records";

function validPhoto(photo: PhotoRef | null) {
  return (
    photo !== null &&
    typeof photo.id === "string" &&
    /^[\w-]+$/.test(photo.id) &&
    typeof photo.name === "string" &&
    photo.name.trim().length > 0 &&
    supportedImage(photo.mime) &&
    Number.isSafeInteger(photo.size) &&
    photo.size > 0 &&
    photo.size <= maxPhotoBytes
  );
}

function SubmissionPhotos({ taskId, round, photos }: { taskId: string; round: number; photos?: PhotoRef[] }) {
  const [open, setOpen] = useState(false);
  if (photos === undefined)
    return <p className="text-muted-foreground text-[length:var(--work-label)]">第 {round} 次填报 · 无照片记录</p>;
  if (!Array.isArray(photos) || photos.length > maxPhotos || !photos.every(validPhoto)) {
    return (
      <p className="text-destructive text-[length:var(--work-label)]">第 {round} 次填报 · 照片信息异常，无法预览</p>
    );
  }
  if (!photos.length)
    return <p className="text-muted-foreground text-[length:var(--work-label)]">第 {round} 次填报 · 未附照片</p>;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-(--series-primary)">
        第 {round} 次填报 · 巡检照片（{photos.length} 张）
      </summary>
      {open && (
        <div className="mt-2">
          <PhotoGallery taskId={taskId} photos={photos} origin={`第 ${round} 次填报`} />
        </div>
      )}
    </details>
  );
}

function ProductionItems({ items, results }: { items: Item[]; results: Results }) {
  return (
    <dl className="space-y-1.5">
      {items.map((item) => (
        <div key={item.id} className="flex flex-wrap gap-x-3">
          <dt className="text-muted-foreground">{item.label}</dt>
          <dd className="whitespace-pre-wrap">{Object.hasOwn(results, item.id) ? results[item.id] : "未填报"}</dd>
        </div>
      ))}
    </dl>
  );
}

function InspectionItems({
  items,
  answers,
  showStandard = false,
}: {
  items: InspectionItem[];
  answers?: Answer[];
  showStandard?: boolean;
}) {
  const values = new Map(
    answers?.map(({ itemId, value }) => [itemId, Array.isArray(value) ? value.join("、") : value]),
  );
  return (
    <dl className="space-y-2.5">
      {items.map((item) => (
        <div key={item.id} className="space-y-1">
          <dt className="font-medium">
            {item.target} · {item.name}
          </dt>
          <dd>
            {showStandard && (
              <p className="text-muted-foreground mb-1 leading-relaxed text-[length:var(--work-label)]">
                {item.standardName} V{item.standardVersion} · {item.standard}
                <br />
                检查方法 · {item.method}
              </p>
            )}
            <span className="whitespace-pre-wrap">{values.get(item.id) ?? "未填报"}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Fields({ record }: { record: RecordDetail }) {
  if ("reportedAt" in record) {
    return (
      <>
        <h3 className="font-medium">{savedText(record.deviceName) ?? "设备名未记录"}</h3>
        <p className="whitespace-pre-wrap">{savedText(record.description) ?? "缺陷描述未记录"}</p>
        <p className="text-muted-foreground">
          {savedText(record.deviceType) ?? "设备类型未记录"} · {savedText(record.deviceId) ?? "设备编号未记录"}
        </p>
        <DefectAttributes item={record} />
        {record.imageryId && <SurveyEvidence key={record.id} item={record} />}
        <div className="border-y py-3">
          <DefectTimes item={record} detail />
        </div>
        <p>
          {levels[record.level]} · {record.shutdown ? "已停机" : "未停机"} · 损失电量{" "}
          {record.lostKwh === null ? "未知" : `${number(record.lostKwh)} kWh`}
        </p>
      </>
    );
  }
  const version = record.planVersion ? ` · 方案 V${record.planVersion}` : "";
  if ("startDate" in record) {
    return (
      <>
        <h3 className="font-medium">{record.title}</h3>
        <p>
          {record.planName}
          {version} · {record.category} · {record.cycle}
        </p>
        {record.withdrawn && <p>项目部　{projectName(record)}</p>}
        <p>
          计划开始 {record.startDate} · 截止 {record.endDate}
        </p>
        <h4 className="border-t pt-3 font-medium">执行项</h4>
        <ProductionItems items={record.items} results={record.itemResults} />
      </>
    );
  }
  const plan = savedInspectionPlan(record);
  return (
    <>
      <h3 className="font-medium">
        {record.title}
        {version}
      </h3>
      <p>派单时间 · {inspectionTime(record.assignedAt) || record.assignedAt}</p>
      <p>
        计划日期 · {plan.period.label}　巡检周期 · {plan.cycle}
      </p>
      <p>工作计划 · {plan.workPlan}</p>
      {record.inspectionItems?.length ? (
        <>
          <h4 className="border-t pt-3 font-medium">巡检项目与最近填报</h4>
          <InspectionItems items={record.inspectionItems} answers={record.answers} showStandard />
        </>
      ) : (
        <p className="text-muted-foreground">此单未保存逐项巡检记录，仅显示原始文字填报。</p>
      )}
    </>
  );
}

const actions = {
  assign: "下达任务",
  report: "设备报缺",
  correct: "订正缺陷原单",
  withdraw: "撤回误报",
  start: "开始处理",
  progress: "记录进展",
  submit: "提交结果",
  return: "退回补充",
  archive: "审核归档",
  reschedule: "调整计划日期",
};

export function RecordBody({ record }: { record: RecordDetail }) {
  const defect = "reportedAt" in record;
  if (defect && record.withdrawal) return <WithdrawnRecord item={record} />;
  const production = "startDate" in record ? record : undefined;
  const status = production ? productionStatus(production) : record.status;
  if (production && status !== "withdrawn") {
    const issue = taskIssues(production);
    if (issue)
      return (
        <div className="space-y-2 text-sm [overflow-wrap:anywhere]">
          <p>
            {production.title} · V{production.version}
          </p>
          <p role="alert">{issue}。原件未能核实，请刷新核对。仅可查看本站记录。</p>
        </div>
      );
  }
  const inspection = "assignedAt" in record ? record : undefined;
  if (inspection && hasWithdrawal(inspection)) return <InspectionTimeline task={inspection} />;
  if (inspection && !hasTaskHistory(inspection)) return <p role="alert">巡检流转记录不完整，请核实后刷新。</p>;
  let round = 0;
  return (
    <div className="space-y-4 leading-relaxed [overflow-wrap:anywhere] text-[length:var(--work-body)] tabular-nums">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-primary rounded-md bg-(--row-selected) px-2 py-0.5 font-medium">
          {Object.hasOwn(names, status) ? names[status] : "状态不明"}
        </span>
        <span className="text-muted-foreground">V{record.version}</span>
      </div>
      <div className="space-y-2">
        <Fields record={record} />
      </div>
      {status !== "withdrawn" && (
        <div className="bg-muted/60 space-y-1 rounded-lg p-3">
          <h3 className="font-medium">{defect ? "最新消缺结果" : "最近填报说明"}</h3>
          <p className="whitespace-pre-wrap">{record.result || "尚未提交"}</p>
        </div>
      )}
      <h3 className="font-medium">
        {defect ? "报缺与消缺记录" : "任务历史"}（{record.history.length}）
      </h3>
      <ol className="space-y-4">
        {record.history.map((event, index) => {
          const step = index + 1;
          const defectEvent = defect ? record.history[index] : undefined;
          const productionEvent = production?.history[index];
          if (event.action === "submit") round++;
          const resubmitted =
            event.action === "submit" && record.history.some((past, i) => i < index && past.action === "return");
          const taskTime = inspection ? inspectionTime : timestamp;
          const label = productionEvent?.action === "withdraw" ? "原号已撤派" : actions[event.action];
          return (
            <li
              key={step}
              className="border-primary/30 before:bg-primary relative space-y-1.5 border-l-2 pl-3 before:absolute before:top-2 before:-left-[5px] before:size-[8px] before:rounded-full"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className={event.action === "return" ? "text-destructive font-medium" : "font-medium"}>
                  {resubmitted ? "重新提交" : label}
                </span>
                {production && <span className="text-muted-foreground text-[length:var(--work-label)]">V{step}</span>}
                <span className="text-muted-foreground text-[length:var(--work-label)]">{roles[event.role].name}</span>
                <time className="text-muted-foreground text-[length:var(--work-label)]" dateTime={event.at}>
                  {defect ? timeText(event.at) : taskTime(event.at) || event.at}
                </time>
              </div>
              {productionEvent?.action === "assign" && production?.originalSchedule && (
                <p>
                  首次计划 {production.originalSchedule.startDate} 至 {production.originalSchedule.endDate}
                </p>
              )}
              {productionEvent?.action === "withdraw" && (
                <p>
                  撤派前计划 {productionEvent.before.startDate} 至 {productionEvent.before.endDate}
                </p>
              )}
              {productionEvent?.action === "reschedule" && (
                <p>
                  原计划 {productionEvent.before.startDate} 至 {productionEvent.before.endDate}
                  <br />
                  调整为 {productionEvent.after.startDate} 至 {productionEvent.after.endDate}
                </p>
              )}
              {event.note && (
                <p className="whitespace-pre-wrap">
                  {event.action === "correct" && "订正原因 · "}
                  {productionEvent?.action === "withdraw" && "撤派原因 · "}
                  {productionEvent?.action === "reschedule" && "调期原因 · "}
                  {inspection ? taskEventNote(inspection.history[index]) : event.note}
                </p>
              )}
              {defectEvent?.action === "correct" && defectEvent.correction && (
                <CorrectionValues {...defectEvent.correction} />
              )}
              {defectEvent?.action === "report" && (
                <p className="text-muted-foreground text-[length:var(--work-label)]">
                  发现时间 {timeText(defectEvent.discoveredAt)}
                </p>
              )}
              {defectEvent?.action === "submit" && (
                <p className="text-muted-foreground text-[length:var(--work-label)]">
                  本次恢复时刻 {timeText(defectEvent.recoveredAt)} · 发现至记录恢复{" "}
                  {elapsedText(defectEvent.recoverySeconds)}
                </p>
              )}
              {"itemResults" in event && event.itemResults && "items" in record && (
                <ProductionItems items={record.items} results={event.itemResults} />
              )}
              {"answers" in event && event.answers?.length && "inspectionItems" in record && record.inspectionItems ? (
                <details>
                  <summary className="cursor-pointer text-(--series-primary)">
                    查看本次逐项填报（{event.answers.length}）
                  </summary>
                  <InspectionItems items={record.inspectionItems} answers={event.answers} />
                </details>
              ) : null}
              {"assignedAt" in record && event.action === "submit" && (
                <SubmissionPhotos
                  taskId={record.id}
                  round={round}
                  photos={"photos" in event ? event.photos : undefined}
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
