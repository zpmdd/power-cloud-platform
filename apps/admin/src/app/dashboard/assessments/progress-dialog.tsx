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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { Choice } from "../metering/controls";
import { type GroupBasis, type GroupMember, type GroupProgress, progressLabels, statuses } from "./assessments";
import {
  type CurrentGroup,
  historyMatches,
  type ProgressHistory,
  type ProgressReceipt,
  progressBlock,
  progressRecorded,
  progressRequest,
  sameGroup,
} from "./group-progress";
import type { Group } from "./group-rows";

function progressText(state: GroupProgress | null) {
  return state ? `${progressLabels[state.status]} · V${state.version}` : "未登记";
}

function Members({ members }: { members: GroupMember[] }) {
  return (
    <ul className="space-y-1 font-mono text-xs wrap-anywhere">
      {members.map((m) => (
        <li key={m.recordId}>
          {m.recordId} · V{m.version} · {statuses[m.status]}
        </li>
      ))}
    </ul>
  );
}

export function HistoryList({ data }: { data: ProgressHistory }) {
  return (
    <div className="space-y-2 text-sm wrap-anywhere">
      <h3 className="font-medium">整组进度历史</h3>
      {!data.historyComplete && <p className="text-muted-foreground">旧版履历不完整，仅列有记录的变更。</p>}
      {!data.history.length && <p className="text-muted-foreground">暂无进度变更记录。</p>}
      {data.history.map((entry) => (
        <div key={entry.version} className="space-y-1 rounded-md border p-2">
          <p>
            {progressText(entry.before)} → {progressText(entry.after)}
          </p>
          <p className="text-muted-foreground text-xs">
            {entry.source === "registration" ? "随单初登" : "整组登记"} · {roles[entry.role].name} ·{" "}
            {timestamp(entry.at)}
          </p>
          <p className="whitespace-pre-wrap">原因　{entry.reason}</p>
          <details>
            <summary className="cursor-pointer">当时成员（{entry.members.length} 笔）</summary>
            <Members members={entry.members} />
          </details>
        </div>
      ))}
    </div>
  );
}

export function ProgressDialog({
  group,
  listed,
  name,
  editing,
  close,
  reload,
}: {
  group: Group;
  listed: GroupBasis;
  name: string;
  editing: boolean;
  close: () => void;
  reload: () => void;
}) {
  const { role } = useStation();
  const base = stationPath(group.site.id, `assessments/groups/${listed.groupId}`);
  const query = new URLSearchParams({ month: group.month });
  const path = `${base}?${query}`;
  const historyPath = `${base}/history?${query}`;
  const source = useResource<CurrentGroup>(role, path);
  const history = useResource<ProgressHistory>(role, historyPath);
  const current =
    source.data && sameGroup(listed, source.data) && Array.isArray(source.data.members) ? source.data : undefined;
  const historyError = history.data ? "进度与履历不符，请刷新核对。" : history.error;
  const records = current && history.data && historyMatches(current, history.data) ? history.data : undefined;
  const blocked = current && progressBlock(group, listed, current);
  const editable = editing && role === "operator" && current && records && !blocked;
  const [status, change] = useState("none");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, failure, execute } = useOperation();
  const changed = status !== "none" || !!reason || confirmed;
  useScopeChangeNotice(changed || busy ? "请先保存或取消整组进度。" : undefined, { navigation: true, month: true });
  const ready =
    editable &&
    Object.hasOwn(progressLabels, status) &&
    status !== current.groupProgress?.status &&
    !!reason.trim() &&
    confirmed &&
    !busy &&
    !failure?.conflict;
  function save() {
    if (!ready || !current) return;
    const body = progressRequest(current, status, reason, confirmed);
    void execute(
      async (signal) => {
        const saved = await jsonRequest<ProgressReceipt>(role, `${base}/progress`, signal, { method: "POST", body });
        try {
          const [next, log] = await Promise.all([
            jsonRequest<CurrentGroup>(role, path, signal),
            jsonRequest<ProgressHistory>(role, historyPath, signal),
          ]);
          if (progressRecorded(current, body, saved, next, log)) return saved;
        } catch {
          // 请求已提交，回读未核清时只允许刷新。
        }
        throw new ApiError("已提交，进度回执与履历尚未核清，请刷新核对，勿重复提交。", 409);
      },
      (saved) => {
        toast.success(`整组考核状态已登记为${progressText(saved)}`);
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
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy}
        onInteractOutside={(event) => {
          if (changed) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (changed) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{editable ? "登记整组考核进度" : "整组考核进度"}</DialogTitle>
          <DialogDescription>整组进度不改动原单或逐笔确认状态，不参与结算。</DialogDescription>
        </DialogHeader>
        <div className="space-y-1 text-sm wrap-anywhere">
          <p>
            {name} · {group.month} · {group.unit} · {group.reference ?? "无原单标识，按单笔独立"}
          </p>
          <details className="text-muted-foreground">
            <summary className="cursor-pointer">组标识</summary>
            {listed.groupId}
          </details>
          <p>
            列表进度　{progressText(listed.groupProgress)} · 本行 {group.items.length} 笔
          </p>
        </div>
        {!current ? (
          <Pending reload={reload} error={source.data ? "原单组与列表不符，请刷新核对。" : source.error} />
        ) : (
          <>
            <div className="space-y-2 text-sm">
              <p>
                原月进度　{progressText(current.groupProgress)} · 全组 {current.members.length} 笔
              </p>
              <Members members={current.members} />
              {blocked && <p role="status">{blocked}</p>}
            </div>
            {records ? <HistoryList data={records} /> : <Pending reload={reload} error={historyError} />}
          </>
        )}
        {editable && (
          <>
            <div className="grid gap-2 text-sm [&_button]:w-full">
              <Label htmlFor="progress-status">新进度</Label>
              <Choice
                id="progress-status"
                label="登记整组考核状态"
                options={{ none: "请选择", ...progressLabels }}
                value={status}
                change={(value) => {
                  change(value);
                  setConfirmed(false);
                }}
                disabled={busy}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="progress-reason">变更原因</Label>
              <Textarea
                id="progress-reason"
                required
                maxLength={1000}
                value={reason}
                disabled={busy}
                onChange={(event) => {
                  setReason(event.target.value);
                  setConfirmed(false);
                }}
              />
            </div>
            <Label className="items-start leading-snug">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy || !reason.trim() || status === "none" || status === current.groupProgress?.status}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              已核对全组成员、阶段和版本，确认仅登记本组进度
            </Label>
          </>
        )}
        <Failure failure={failure} onRefresh={reload} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {editable ? "取消" : "关闭"}
          </Button>
          {editable && (
            <Button disabled={!ready} onClick={save}>
              {busy ? "正在核对…" : "保存进度"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
