import { useState } from "react";

import { ArrowRight } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { type Day, number, type Role, roles, timestamp, validReading } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { PlanVersions } from "../metering/plan-detail";
import { usePlanTrace } from "../metering/plan-trace";

export type GenerationMonth = {
  stationId: string;
  month: string;
  planKwh: number | null;
  planVersion: number;
  missingDates: string[];
};

type RecordEntry = {
  version: number;
  beforeKwh: number | null;
  kwh: number;
  reason: string | null;
  role: Role | null;
  at: string | null;
};

type DialogProps = {
  data: GenerationMonth;
  close: () => void;
  refresh: () => void;
};

export function GenerationHistory({
  data,
  day,
  close,
  refresh,
  edit,
}: DialogProps & {
  day?: Day;
  edit: () => void;
}) {
  const { station, role } = useStation();
  const period = day?.date ?? data.month;
  const version = day?.version ?? data.planVersion;
  const path = `generation/${day ? "days" : "plans"}/${period}/history`;
  const lookup = usePlanTrace(station.id, "generation", day ? undefined : period);
  const { trace } = lookup;
  const log = useResource<RecordEntry[]>(role, day || lookup.legacy ? stationPath(station.id, path) : null);
  const history = day || lookup.legacy ? log : lookup;
  const latest = log.data?.at(-1);
  const changed = trace
    ? trace.activeVersion !== version || trace.activeKwh !== data.planKwh
    : latest && latest.version !== version;
  const dismiss = changed ? refresh : close;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto wrap-anywhere sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{day ? "日报补录与修订记录" : "发电计划历史"}</DialogTitle>
          <DialogDescription>
            {station.name} · {period} · V{version}
          </DialogDescription>
        </DialogHeader>
        {!trace && !log.data && <Pending {...history} />}
        {changed && <Pending error="记录版本已变化，请重新加载本月数据。" reload={refresh} />}
        {trace && <PlanVersions history={trace} unit="kWh" />}
        {log.data?.length === 0 && <Empty>暂无补录或修订记录</Empty>}
        {log.data && log.data.length > 0 && (
          <ol className="divide-y">
            {log.data
              .slice()
              .reverse()
              .map((item) => (
                <li key={item.version} className="space-y-1.5 py-3 first:pt-0">
                  <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
                    <span className="text-(--series-primary)">V{item.version}</span>
                    {item.beforeKwh !== null && (
                      <>
                        {number(item.beforeKwh)} <ArrowRight className="text-muted-foreground size-3.5" />
                      </>
                    )}
                    {number(item.kwh)} kWh
                  </div>
                  <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{item.reason ?? "原有计划"}</p>
                  {item.role && item.at && (
                    <p className="text-muted-foreground text-xs">
                      {item.beforeKwh === null && (day ? "补录 · " : "新建 · ")}
                      {roles[item.role].name} · {timestamp(item.at)}
                    </p>
                  )}
                </li>
              ))}
          </ol>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={dismiss}>
            关闭
          </Button>
          {role === "operator" && (trace ?? log.data) && !changed && (
            <Button type="button" onClick={edit}>
              {day ? "修订日报" : "修订计划"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GenerationEditor({
  data,
  fill,
  close,
  refresh,
  onFilled,
  onCloseAutoFocus,
}: DialogProps & { fill: boolean; onFilled: (date: string) => void; onCloseAutoFocus?: (event: Event) => void }) {
  const { role, station } = useStation();
  const [date, setDate] = useState(data.missingDates.length === 1 ? data.missingDates[0] : "");
  const [value, setValue] = useState(fill ? "" : String(data.planKwh ?? ""));
  const [reason, setReason] = useState("");
  const { busy, failure, execute } = useOperation();
  const dirty = !fill && (value !== String(data.planKwh ?? "") || !!reason);
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty);
  useScopeChangeNotice(!fill && (dirty || busy) ? "请先保存或取消当前月计划。" : undefined, {
    month: true,
    navigation: true,
  });
  const dismiss = () => confirmDiscard(failure?.conflict ? refresh : close);
  const planAction = data.planKwh === null ? "新建发电计划" : "修订发电计划";
  const title = fill ? "补录生产日报" : planAction;
  const valid = validReading(value);
  const unchanged = !fill && valid && Number(value) === data.planKwh;
  const canSave =
    role === "operator" &&
    valid &&
    !unchanged &&
    Boolean(reason.trim()) &&
    (!fill || data.missingDates.includes(date)) &&
    !busy &&
    !failure?.conflict;

  function save() {
    if (!canSave) return;
    const fields = { kwh: Number(value), reason: reason.trim() };
    const resource = fill ? `generation/days/${date}` : `generation/plans/${data.month}`;
    void execute(
      (signal) =>
        jsonRequest<GenerationMonth>(
          role,
          stationPath(station.id, resource),
          signal,
          fill ? { method: "POST", body: fields } : { method: "PUT", body: { ...fields, version: data.planVersion } },
        ),
      (next) => {
        toast.success(fill ? "日报已补录" : "发电计划已保存", {
          description: `${fill ? date : next.month} · ${number(fields.kwh)} kWh`,
        });
        if (fill) onFilled(date);
        else refresh();
      },
    );
  }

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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {station.name} · {data.month}
            {!fill && data.planKwh !== null && ` · 当前 V${data.planVersion}，${number(data.planKwh)} kWh`}
          </DialogDescription>
        </DialogHeader>
        <form
          id="generation-entry"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {fill && (
            <div className="space-y-2">
              <Label htmlFor="missing-date">缺报日期</Label>
              <Select value={date} onValueChange={setDate} disabled={busy || failure?.conflict}>
                <SelectTrigger id="missing-date" className="w-full">
                  <SelectValue placeholder="请选择缺报日期" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {data.missingDates.map((day) => (
                    <SelectItem key={day} value={day}>
                      {day}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="generation-kwh">{fill ? "日发电量" : "月计划发电量"}（kWh）</Label>
            <Input
              id="generation-kwh"
              className="tabular-nums"
              inputMode="numeric"
              required
              value={value}
              aria-invalid={Boolean(value) && !valid}
              disabled={busy || failure?.conflict}
              onChange={(event) => setValue(event.target.value)}
              placeholder="0 至 1,000,000,000 的整数"
            />
            {value && !valid && <p className="text-destructive text-sm">请输入 0 至 1,000,000,000 的整数。</p>}
            {unchanged && reason.trim() && <p className="text-muted-foreground text-sm">电量与当前计划相同。</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="generation-reason">{fill ? "补录原因" : "计划依据或调整原因"}</Label>
            <Textarea
              id="generation-reason"
              required
              maxLength={1000}
              value={reason}
              disabled={busy || failure?.conflict}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
        </form>
        {discardDialog}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
            取消
          </Button>
          <Button form="generation-entry" type="submit" disabled={!canSave}>
            {busy ? "正在保存…" : title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
