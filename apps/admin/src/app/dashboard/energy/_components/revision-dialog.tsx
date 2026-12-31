import { useRef, useState } from "react";

import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { type Day, type Energy, number, type Revision, roles, signed, timestamp, validReading } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Empty, Failure, Pending } from "../../_components/state";
import type { DayView } from "./energy-report";

function RevisionHistory({ entries }: { entries: Revision[] }) {
  if (!entries.length) return <Empty>该日报尚无修订记录</Empty>;
  return (
    <ol className="divide-y">
      {entries
        .slice()
        .reverse()
        .map((entry) => (
          <li key={entry.version} className="space-y-1 py-3 first:pt-0">
            <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
              <span className="text-(--series-primary)">V{entry.version}</span>
              {number(entry.beforeKwh)} <ArrowRight className="text-muted-foreground size-3.5" />
              {number(entry.kwh)} kWh
            </div>
            <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{entry.reason}</p>
            <div className="text-muted-foreground text-(length:--work-note)">
              {roles[entry.role].name} · {timestamp(entry.at)}
            </div>
          </li>
        ))}
    </ol>
  );
}

export function RevisionDialog({
  day,
  energy,
  view,
  onCloseAutoFocus,
  saved,
  close,
  refresh,
}: {
  day: Day;
  energy: Energy;
  view: DayView;
  onCloseAutoFocus?: (event: Event) => void;
  saved: (report: Energy) => void;
  close: () => void;
  refresh: () => void;
}) {
  const { role, station } = useStation();
  const [value, setValue] = useState(String(day.kwh));
  const [reason, setReason] = useState("");
  const [panel, setPanel] = useState<DayView | "editHistory">(view);
  const heading = useRef<HTMLHeadingElement>(null);
  const history = panel !== "edit";
  const records = useResource<Revision[]>(role, history ? stationPath(station.id, `energy/${day.date}/history`) : null);
  const [seenVersion, setSeenVersion] = useState(day.version);
  const latest = Math.max(seenVersion, records.data?.at(-1)?.version ?? day.version);
  const changed = latest > day.version;
  const { busy, failure, execute } = useOperation();
  const valid = validReading(value);
  const delta = Number(value) - day.kwh;
  const conflict = changed || failure?.conflict;
  const dismiss = conflict ? refresh : close;
  const notice = changed ? `编辑依据 V${day.version}，最新记录 V${latest}` : failure?.message?.replace(/。$/, "");
  const canSave = role === "operator" && valid && delta !== 0 && Boolean(reason.trim()) && !busy && !conflict;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto wrap-anywhere sm:max-w-md"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {history ? "日报修订记录" : "修订生产日报"}
          </DialogTitle>
          <DialogDescription>
            {station.name} · {day.date}
            {!changed && ` · V${day.version}`}
          </DialogDescription>
        </DialogHeader>
        {conflict && (
          <Failure
            failure={{
              conflict: true,
              message: `${notice}。${panel === "history" ? "请重新加载后再修订。" : "重新加载将丢弃草稿，请先复制所需内容。"}`,
            }}
            onRefresh={refresh}
          />
        )}
        {history && !records.data && <Pending {...records} />}
        {history && records.data && <RevisionHistory entries={records.data} />}
        {!history && (
          <form
            id="revision"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!canSave) return;
              void execute(
                (signal) =>
                  jsonRequest<Energy>(role, stationPath(station.id, `energy/${day.date}`), signal, {
                    method: "PUT",
                    body: { kwh: Number(value), version: day.version, reason: reason.trim() },
                  }),
                saved,
              );
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="energy">修订后发电量（kWh）</Label>
              <Input
                id="energy"
                value={value}
                inputMode="numeric"
                required
                aria-invalid={!valid}
                maxLength={10}
                disabled={busy}
                onChange={(event) => setValue(event.target.value)}
                className="tabular-nums"
              />
              {!valid && (
                <p className="text-destructive text-(length:--work-body)">请输入 0 至 1,000,000,000 的整数。</p>
              )}
            </div>
            <dl className="bg-muted/60 space-y-1.5 rounded-lg p-3 text-[0.8125rem] tabular-nums">
              <div className="flex justify-between">
                <dt>原发电量</dt>
                <dd>{number(day.kwh)} kWh</dd>
              </div>
              <div className="flex justify-between">
                <dt>本次调整</dt>
                <dd>{valid ? `${signed(delta)} kWh` : "—"}</dd>
              </div>
              <div className="flex justify-between border-t pt-2 font-medium">
                <dt>预计月发电量</dt>
                <dd>{valid ? `${number(energy.actualKwh + delta)} kWh` : "—"}</dd>
              </div>
            </dl>
            <div className="space-y-2">
              <Label htmlFor="reason">修订原因</Label>
              <Textarea
                id="reason"
                value={reason}
                disabled={busy}
                required
                maxLength={1000}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {!conflict && <Failure failure={failure} />}
          </form>
        )}
        <DialogFooter>
          {!history && (
            <Button
              type="button"
              disabled={busy}
              variant="ghost"
              className="sm:mr-auto"
              onClick={() => {
                heading.current?.focus();
                setPanel("editHistory");
              }}
            >
              修订记录
            </Button>
          )}
          <Button type="button" disabled={busy} variant="outline" onClick={dismiss}>
            {history ? "关闭" : "取消"}
          </Button>
          {history && role === "operator" && (panel === "editHistory" || !changed) && (
            <Button
              onClick={() => {
                heading.current?.focus();
                setSeenVersion(latest);
                setPanel("edit");
              }}
            >
              {panel === "editHistory" ? "返回编辑" : "修订日报"}
            </Button>
          )}
          {!history && (
            <Button type="submit" form="revision" disabled={!canSave}>
              {busy ? "正在保存…" : "保存修订"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
