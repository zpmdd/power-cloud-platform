import { useState } from "react";

import { Archive, ClipboardPlus, CornerUpLeft, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  type Detail,
  detailPath,
  elapsedText,
  levels,
  type ManagedCategory,
  permission,
} from "./defects";
import { StatusLabel } from "./fields";

const actions = {
  report: { label: "设备报缺", icon: ClipboardPlus },
  submit: { label: "提交审核", icon: Send },
  return: { label: "退回补充", icon: CornerUpLeft },
  archive: { label: "审核归档", icon: Archive },
};

const outcomes = { submit: "消缺结果已提交审核", return: "已退回，等待运行员补充", archive: "缺陷已归档" };

function Timeline({ history }: { history: Detail["history"] }) {
  return (
    <div className="space-y-4 p-4 @xl:px-5">
      <h3 className="panel-title">
        处理时间线 <span className="text-muted-foreground ml-1 text-xs font-normal">东八区</span>
      </h3>
      <ol>
        {history.map((event, index) => {
          const { label, icon: Icon } = actions[event.action];
          const resubmitted = event.action === "submit" && history[index - 1]?.action === "return";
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
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Processing({ item, refresh }: { item: Detail; refresh: () => void }) {
  const { role } = useStation();
  const access = permission(role, item.status);
  const submitting = access === "submit";
  const [note, setNote] = useState(submitting ? item.result : "");
  const [confirming, setConfirming] = useState(false);
  const { busy, failure, execute } = useOperation();
  const blocked = busy || Boolean(failure?.conflict);
  const last = item.history.at(-1);

  function perform(action: Action) {
    if (blocked || access !== (action === "submit" ? "submit" : "review")) return;
    if (action !== "archive" && !note.trim()) return;
    setConfirming(false);
    void execute(
      (signal) => changeDefect(role, item, signal, action, note),
      () => {
        toast.success(outcomes[action], { description: `${item.deviceName} · ${item.categoryName}` });
        refresh();
      },
    );
  }

  return (
    <div className="space-y-4 border-b p-4 text-sm @xl:px-5">
      {last?.action === "return" && (
        <div className="space-y-1 rounded-lg bg-red-500/5 p-3 text-red-700 dark:text-red-300">
          <p className="flex items-center gap-2 font-medium">
            <CornerUpLeft className="size-4" />
            退回原因
          </p>
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{last.note}</p>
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
          <div className="space-y-2">
            <Label htmlFor="defect-note">{submitting ? "消缺措施与处理结果" : "审核意见"}</Label>
            <Textarea
              id="defect-note"
              required={submitting}
              maxLength={1000}
              disabled={blocked}
              value={note}
              className="min-h-20"
              onChange={(event) => setNote(event.target.value)}
              placeholder={submitting ? "填写已采取的措施和复测结果" : "退回时必填原因，归档时可选填"}
            />
          </div>
          <Failure failure={failure} onRefresh={refresh} />
          <div className="flex flex-wrap justify-end gap-2">
            {submitting ? (
              <Button disabled={blocked || !note.trim()} onClick={() => perform("submit")}>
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
                        。归档后保留全部记录，无法再退回。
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
  const fields = [
    ["所属设备", `${item.deviceName} · ${item.deviceId}`],
    ["报缺时间", timestamp(item.reportedAt)],
    ["缺陷等级", levels[item.level]],
    ["停机情况", item.shutdown ? "已停机" : "未停机"],
    [
      "归档时间",
      item.archivedAt && Number.isFinite(Date.parse(item.archivedAt)) ? timestamp(item.archivedAt) : "未记录",
    ],
    ["报缺至归档", elapsedText(item.elapsedSeconds)],
    ["损失电量", item.lostKwh === null ? "未知" : `${number(item.lostKwh)} kWh`],
    ["缺陷位置", item.location || "未填写"],
  ];

  return (
    <section className="panel">
      <div className="space-y-3 border-b p-4 @xl:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold [overflow-wrap:anywhere]">
            {item.deviceType} · {item.categoryName}
          </h2>
          <StatusLabel status={item.status} />
          <span className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
            #{item.id} · V{item.version}
          </span>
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
      </div>
      <Processing key={item.version} item={item} refresh={refresh} />
      <Timeline history={item.history} />
    </section>
  );
}
