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
import { jsonRequest } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import type { Entry } from "./shared";
import type { Holder } from "./statistics";

type Fields = Holder & { number: string; reviewDate: string; category: string };
const actions = { baseline: "原有记录", create: "新增", update: "修改", void: "已作废" };
type HistoryEvent = {
  certificateId: string;
  version: number;
  at: string;
  role: Role | null;
  action: keyof typeof actions;
  reason: string;
  fields: Fields;
};
type PanelProps = { path: string; close: () => void };
export type HistoryPanel = { kind: "voided" } | { kind: "history"; id: string };

export function CertificateHistory({ panel, path, close }: PanelProps & { panel: HistoryPanel }) {
  const { role, station } = useStation();
  const [picked, setPicked] = useState("");
  const id = panel.kind === "history" ? panel.id : picked;
  const report = useResource<HistoryEvent[]>(role, id ? `${path}/${encodeURIComponent(id)}/history` : `${path}/voided`);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{id ? "证件历史" : "作废记录"}</DialogTitle>
          <DialogDescription>
            {station.name} ·{" "}
            {id ? "按版本倒序排列，原有记录从首次留存的版本起展示。" : "本站全部作废证件，不受在册筛选条件影响。"}
          </DialogDescription>
        </DialogHeader>
        {picked && (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setPicked("")}>
            返回作废记录
          </Button>
        )}
        {!report.data && <Pending {...report} />}
        {report.data?.length === 0 && <Empty>暂无记录</Empty>}
        <ol className="divide-y text-sm">
          {report.data?.map(({ fields, at, role: actor, action, version, reason, certificateId }) => (
            <li key={`${certificateId}/${version}`} className="space-y-2 py-3 wrap-anywhere">
              <div className="flex flex-wrap items-center gap-2">
                <strong>
                  V{version} · {actions[action]}
                </strong>
                <span className="text-muted-foreground text-xs">
                  {timestamp(at)} {actor && roles[actor].name}
                </span>
                {!id && (
                  <Button variant="outline" size="sm" className="ml-auto" onClick={() => setPicked(certificateId)}>
                    查看历史
                  </Button>
                )}
              </div>
              <p>
                {fields.person}（{fields.personId}） · {fields.department} / {fields.project}
              </p>
              <p>
                {fields.category} · {fields.number} · 复审日期 {fields.reviewDate}
              </p>
              {reason && <p className="bg-muted rounded-md p-2 whitespace-pre-wrap">作废原因 · {reason}</p>}
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}

export function VoidDialog({ item, path, close, refresh }: PanelProps & { item: Entry & Fields; refresh: () => void }) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const ready = !busy && !failure?.conflict && confirm && Boolean(reason.trim());
  function submit() {
    if (!ready) return;
    void execute(
      (signal) =>
        jsonRequest<Entry>(role, `${path}/${encodeURIComponent(item.id)}/void`, signal, {
          method: "POST",
          body: { version: item.version, reason: reason.trim(), confirm },
        }),
      () => {
        toast.success("证件已作废，可在作废记录中查看历史");
        refresh();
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
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>作废证件</DialogTitle>
          <DialogDescription>
            {station.name} · V{item.version} · 此操作不可撤销。证件将退出在册统计，历史记录与培训资料保留。
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted space-y-1 rounded-lg p-3 wrap-anywhere">
          <p className="font-medium">
            {item.person} · {item.personId} · {item.category}
          </p>
          <p>
            {item.number} · 复审日期 {item.reviewDate}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="training-void-reason">作废原因</Label>
          <Textarea
            id="training-void-reason"
            required
            disabled={busy}
            value={reason}
            maxLength={240}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <Label htmlFor="training-void-confirm">
          <input
            id="training-void-confirm"
            type="checkbox"
            disabled={busy}
            checked={confirm}
            onChange={(event) => setConfirm(event.target.checked)}
          />
          已核对人员与证件编号，确认作废
        </Label>
        <Failure failure={failure} onRefresh={refresh} />
        <DialogFooter>
          <Button disabled={busy} variant="outline" onClick={close}>
            取消
          </Button>
          <Button disabled={!ready} variant="destructive" onClick={submit}>
            {busy ? "正在作废…" : "确认作废"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
