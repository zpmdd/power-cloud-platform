import { useState } from "react";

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
import { useOperation } from "@/hooks/use-resource";
import { ApiError, isSnapshot, jsonRequest, stationPath } from "@/lib/api";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { Choice } from "../metering/controls";
import { type GroupProgress, progressLabels } from "./assessments";
import { type Group, groupStatuses } from "./group-rows";

type Reply = GroupProgress & { stationId: string; month: string; recordId: string };

export function ProgressDialog({
  group,
  name,
  close,
  reload,
}: {
  group: Group;
  name: string;
  close: () => void;
  reload: () => void;
}) {
  const { role } = useStation();
  const { site, month, items, progress } = group;
  const initial = progress?.status ?? "none";
  const [status, change] = useState<string>(initial);
  const { busy, failure, execute } = useOperation();
  const changed = status !== initial;
  useScopeChangeNotice(changed || busy ? "请先保存或取消整组进度。" : undefined, { navigation: true, month: true });
  const ready =
    group.original &&
    role === "operator" &&
    changed &&
    Object.hasOwn(progressLabels, status) &&
    !busy &&
    !failure?.conflict;
  function save() {
    if (!ready) return;
    const recordId = items[0].id;
    const progressVersion = progress?.version ?? 0;
    void execute(
      async (signal) => {
        const saved = await jsonRequest<Reply>(role, stationPath(site.id, "assessments"), signal, {
          method: "POST",
          body: { recordId, progressVersion, groupStatus: status },
        });
        if (
          saved.stationId !== site.id ||
          saved.recordId !== recordId ||
          saved.month !== month ||
          saved.status !== status ||
          !isSnapshot(saved.id) ||
          (progress && progress.id !== saved.id) ||
          saved.version !== progressVersion + 1
        )
          throw new ApiError("整组进度回执不符，请刷新核对。", 409);
        return saved;
      },
      (saved) => {
        toast.success(`整组考核状态已登记为${progressLabels[saved.status]}`);
        reload();
      },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        onInteractOutside={(event) => {
          if (changed) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>登记整组考核进度</DialogTitle>
          <DialogDescription>本机虚构登记。仅记录原单进度，选择“已确认”不会确认单笔或发起审批。</DialogDescription>
        </DialogHeader>
        <div className="space-y-1 text-sm wrap-anywhere">
          <p>
            {name} · {month} · {group.unit}
          </p>
          <p>
            原单　{group.reference ?? "未填标识，按单笔登记"} · {items.length} 笔
          </p>
          <p>
            当前整组进度　{groupStatuses[group.groupStatus]}
            {progress && ` · V${progress.version}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          整组考核状态
          <Choice
            label="登记整组考核状态"
            options={progress ? progressLabels : { none: "请选择", ...progressLabels }}
            value={status}
            change={change}
            disabled={busy}
          />
        </div>
        <Failure failure={failure} onRefresh={reload} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button disabled={!ready} onClick={save}>
            {busy ? "正在保存…" : "保存进度"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
