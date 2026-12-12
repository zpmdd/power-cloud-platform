import { useState } from "react";

import { Archive, ClipboardPlus, Clock, CornerUpLeft, History, NotebookPen, Send } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { number, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import {
  type Action,
  categoryLabel,
  changeDefect,
  type Defect,
  type Detail,
  detailPath,
  elapsedText,
  levels,
  type ManagedCategory,
  permission,
  timeText,
} from "./defects";
import { StatusLabel } from "./fields";

const actions = {
  report: { label: "设备报缺", icon: ClipboardPlus },
  start: { label: "开始处理", icon: Clock },
  progress: { label: "处理进展", icon: NotebookPen },
  submit: { label: "提交审核", icon: Send },
  return: { label: "退回补充", icon: CornerUpLeft },
  archive: { label: "审核归档", icon: Archive },
};

const outcomes = {
  start: "已记录开始处理时间",
  progress: "处理进展已保存",
  submit: "消缺结果已提交审核",
  return: "已退回，等待运行员补充",
  archive: "缺陷已归档",
};

function Timeline({ history, newestFirst }: { history: Detail["history"]; newestFirst?: boolean }) {
  const firstSubmission = history.find((event) => event.action === "submit");
  const events = newestFirst ? [...history].reverse() : history;
  if (!events.length) return <p className="text-muted-foreground text-sm">暂无处理记录。</p>;
  return (
    <ol>
      {events.map((event) => {
        const { label, icon: Icon } = actions[event.action];
        const resubmitted = event.action === "submit" && event !== firstSubmission;
        return (
          <li
            key={event.version}
            className="relative flex gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3.5 not-last:before:border-l last:pb-0"
          >
            <span className="bg-card text-muted-foreground relative grid size-7 shrink-0 place-items-center rounded-full border">
              <Icon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <strong className="text-[0.8125rem] font-medium">{resubmitted ? "重新提交" : label}</strong>
                <span className="text-muted-foreground text-xs">
                  {roles[event.role].name} · V{event.version}
                </span>
                <time dateTime={event.at} className="text-muted-foreground text-xs tabular-nums @2xl:ml-auto">
                  {timestamp(event.at)}
                </time>
              </div>
              {event.note && (
                <p className="mt-1 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">
                  {event.note}
                </p>
              )}
              {event.action === "report" && (
                <p className="text-muted-foreground mt-1 text-xs tabular-nums">
                  发现时间 {timeText(event.discoveredAt)}
                </p>
              )}
              {event.action === "submit" && (
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed tabular-nums">
                  本次恢复时刻 {timeText(event.recoveredAt)}
                  {event.recoveredAt && <> · 发现至记录恢复 {elapsedText(event.recoverySeconds)}</>}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Processing({ item, update, refresh }: { item: Detail; update: (item: Detail) => void; refresh: () => void }) {
  const { role } = useStation();
  const access = permission(role, item.status);
  const submitting = access === "submit";
  const [note, setNote] = useState(submitting ? item.result : "");
  const [progress, setProgress] = useState<string | null>(null);
  const [recoveredAt, setRecoveredAt] = useState("");
  const [confirming, setConfirming] = useState(false);
  const { busy, failure, execute } = useOperation();
  const blocked = busy || Boolean(failure?.conflict);
  const progressNote = progress?.trim() ?? "";
  const returned = item.status === "returned" && item.history.findLast((event) => event.action === "return");
  const previous = returned && item.history.findLast((event) => event.action === "submit");
  const earlyRecovery = Boolean(
    recoveredAt && item.discoveredAt && Date.parse(`${recoveredAt}+08:00`) < Date.parse(item.discoveredAt),
  );

  function perform(action: Action, content = note) {
    if (blocked || access !== (action === "return" || action === "archive" ? "review" : "submit")) return;
    if (action === "start" && item.startedAt) return;
    if (action === "submit" && (earlyRecovery || progressNote)) return;
    if (action !== "archive" && action !== "start" && !content.trim()) return;
    setConfirming(false);
    void execute(
      (signal) => changeDefect(role, item, signal, action, content, recoveredAt),
      (updated) => {
        toast.success(outcomes[action], { description: `${item.deviceName} · ${item.categoryName}` });
        if (action === "progress") setProgress(null);
        if (action === "start" || action === "progress") update(updated);
        else refresh();
      },
    );
  }

  return (
    <div className="space-y-4 border-b p-4 text-sm @xl:px-5">
      {returned && (
        <div className="space-y-1 rounded-lg bg-red-500/5 p-3 text-red-700 dark:text-red-300">
          <p className="flex items-center gap-2 font-medium">
            <CornerUpLeft className="size-4" />
            退回原因
          </p>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{returned.note}</p>
          {previous && "recoveredAt" in previous && (
            <p className="text-xs leading-relaxed">
              上次提交的恢复时刻 {timeText(previous.recoveredAt)}。修订时需重新确认，留空不沿用。
            </p>
          )}
        </div>
      )}
      {item.result && !submitting && (
        <div className="space-y-1.5">
          <h3 className="font-medium">最新处理结果</h3>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap text-(--axis-ink)">{item.result}</p>
        </div>
      )}
      {access && (
        <>
          {submitting && "startedAt" in item && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                {!item.startedAt && (
                  <Button size="sm" variant="outline" disabled={blocked} onClick={() => perform("start", "")}>
                    <Clock />
                    记录开始处理
                  </Button>
                )}
                {progress === null && (
                  <Button size="sm" variant="outline" disabled={blocked} onClick={() => setProgress("")}>
                    <NotebookPen />
                    记录进展
                  </Button>
                )}
                <span className="text-muted-foreground text-xs">
                  {progressNote ? "进展尚未保存，请先保存或取消编辑。" : "可直接提交结果，无需先记录进展。"}
                </span>
              </div>
              {progress !== null && (
                <div className="bg-muted/30 space-y-2 rounded-lg border p-3">
                  <Label htmlFor="defect-progress">本次处理进展</Label>
                  <Textarea
                    id="defect-progress"
                    maxLength={1000}
                    value={progress}
                    disabled={blocked}
                    placeholder="填写检查情况或已完成的处理步骤"
                    onChange={(event) => setProgress(event.target.value)}
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <span className="text-muted-foreground mr-auto text-xs">仅追加到时间线，不提交审核。</span>
                    <Button size="sm" variant="ghost" disabled={blocked} onClick={() => setProgress(null)}>
                      取消
                    </Button>
                    <Button
                      size="sm"
                      disabled={!progressNote || blocked}
                      onClick={() => perform("progress", progressNote)}
                    >
                      保存进展
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
          <form
            id="defect-processing"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (submitting) perform("submit");
            }}
          >
            <Label htmlFor="defect-note">
              {returned && "修订"}
              {submitting ? "消缺措施与处理结果" : "审核意见"}
            </Label>
            <Textarea
              id="defect-note"
              required={submitting}
              aria-describedby={submitting ? undefined : "defect-review-help"}
              maxLength={1000}
              disabled={blocked}
              value={note}
              className="min-h-20"
              onChange={(event) => setNote(event.target.value)}
              placeholder={submitting ? "填写已采取的措施和复测结果" : "填写审核意见"}
            />
            {!submitting && (
              <p id="defect-review-help" className="text-muted-foreground text-xs">
                退回补充时必须写明原因，审核归档时可留空。
              </p>
            )}
            {submitting && "recoveredAt" in item && (
              <div className="space-y-2">
                <Label htmlFor="defect-recovered">本次恢复时刻（选填，东八区）</Label>
                <Input
                  id="defect-recovered"
                  type="datetime-local"
                  step={1}
                  min={item.discoveredAt?.slice(0, 19)}
                  className="max-w-sm"
                  value={recoveredAt}
                  disabled={blocked}
                  aria-invalid={earlyRecovery}
                  onChange={(event) => setRecoveredAt(event.target.value)}
                />
                {earlyRecovery ? (
                  <p role="alert" className="text-destructive text-xs">
                    恢复时刻不能早于发现时间。
                  </p>
                ) : (
                  <p className="text-muted-foreground text-xs">仅在有明确恢复时间时填写，归档不会自动补记。</p>
                )}
              </div>
            )}
          </form>
          <Failure failure={failure} onRefresh={refresh} />
          <div className="flex flex-wrap justify-end gap-2">
            {submitting ? (
              <Button
                type="submit"
                form="defect-processing"
                disabled={blocked || !note.trim() || earlyRecovery || Boolean(progressNote)}
              >
                <Send />
                {item.status === "returned" ? "重新提交" : "提交审核"}
              </Button>
            ) : (
              <>
                <Button variant="outline" disabled={blocked || !note.trim()} onClick={() => perform("return")}>
                  <CornerUpLeft />
                  退回补充
                </Button>
                <Button disabled={blocked} onClick={() => setConfirming(true)}>
                  <Archive />
                  审核归档
                </Button>
                <Dialog open={confirming} onOpenChange={setConfirming}>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>确认归档这条缺陷？</DialogTitle>
                      <DialogDescription>
                        {item.deviceName} · {item.categoryName} · #{item.id.slice(0, 8)}
                        。本次恢复时刻 {timeText(item.recoveredAt)}。归档后保留全部记录，无法再退回。
                      </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setConfirming(false)}>
                        取消
                      </Button>
                      <Button onClick={() => perform("archive")}>确认归档</Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </>
            )}
          </div>
        </>
      )}
      {!access && (
        <p className="text-muted-foreground text-[0.8125rem]">
          {item.status === "archived" && "已归档，处理记录只读。归档不会更改设备告警状态。"}
          {item.status === "submitted" && "等待审核员审核消缺结果。"}
          {(item.status === "reported" || item.status === "returned") && "等待运行员提交消缺结果。"}
        </p>
      )}
    </div>
  );
}

export function DefectDetail({
  id,
  currentCategory,
  refresh,
}: {
  id: string;
  currentCategory?: ManagedCategory;
  refresh: () => void;
}) {
  const { station, role } = useStation();
  const detail = useResource<Detail>(role, detailPath(station.id, id));
  const item = detail.data;
  if (!item) return <Pending {...detail} />;
  if (item.id !== id || item.stationId !== station.id) {
    return <Pending error="工单与所选电站或编号不符，请重新加载。" reload={refresh} />;
  }
  return (
    <section className="panel">
      <DefectSummary item={item} currentCategory={currentCategory} history={item.history} />
      <Processing item={item} update={detail.replace} refresh={refresh} />
      <div className="space-y-4 p-4 @xl:px-5">
        <h3 className="panel-title">
          处理时间线 <span className="text-muted-foreground ml-1 text-xs font-normal">东八区</span>
        </h3>
        <Timeline history={item.history} />
      </div>
    </section>
  );
}

export function DefectSummary({
  item,
  currentCategory,
  history,
}: {
  item: Defect;
  currentCategory?: ManagedCategory;
  history?: Detail["history"];
}) {
  const fields = [
    ["所属设备", `${item.deviceName} · ${item.deviceId}`],
    ["缺陷等级", levels[item.level]],
    ["缺陷位置", item.location || "未填写"],
    ["损失电量", item.lostKwh === null ? "未知" : `${number(item.lostKwh)} kWh`],
    ["报缺时停机情况", item.shutdown ? "已停机" : "未停机"],
    ["开始处理", timeText(item.startedAt)],
    ["发现时间", timeText(item.discoveredAt)],
    ["报缺时间", timeText(item.reportedAt)],
    ["本次恢复时刻", timeText(item.recoveredAt)],
    ["归档时间", timeText(item.archivedAt)],
    ["发现至记录恢复", elapsedText(item.recoverySeconds)],
    ["报缺至归档", elapsedText(item.elapsedSeconds)],
  ];

  return (
    <div className="space-y-3 border-b p-4 @xl:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold [overflow-wrap:anywhere]">
          {item.deviceType} · {item.categoryName}
        </h2>
        <StatusLabel status={item.status} />
        <span className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          #{item.id} · V{item.version}
        </span>
        {history && (
          <Dialog>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline" className="ml-auto">
                <History />
                历次记录（{history.length}）
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>历次处理与审核记录</DialogTitle>
                <DialogDescription className="[overflow-wrap:anywhere]">
                  {item.deviceName} · {item.categoryName} · #{item.id} · 东八区，最新记录在前
                </DialogDescription>
              </DialogHeader>
              <Timeline history={history} newestFirst />
            </DialogContent>
          </Dialog>
        )}
      </div>
      {currentCategory && (!currentCategory.enabled || currentCategory.name !== item.categoryName) && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          工单保留报缺时的类别名称，当前类别为{categoryLabel(currentCategory, false)}。
        </p>
      )}
      <p className="text-sm leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">{item.description}</p>
      <dl className="grid gap-x-4 gap-y-2 text-[0.8125rem] @xl:grid-cols-2">
        {fields.map(([name, value]) => (
          <div key={name} className="flex flex-wrap gap-x-3 gap-y-1">
            <dt className="text-muted-foreground shrink-0">{name}</dt>
            <dd className="[overflow-wrap:anywhere] tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground text-xs leading-relaxed">
        时间均为东八区。仅作缺陷记录，不改变设备状态，不能据此推算停机时长。
      </p>
    </div>
  );
}
