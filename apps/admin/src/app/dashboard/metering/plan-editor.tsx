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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Station } from "@/lib/power";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import type { GenerationMonth } from "../daily/generation-dialog";
import { Choice } from "./controls";
import { decimal, parseReading } from "./metering";
import { type PlanLine, planTypes } from "./plan-rows";

type EditorProps = {
  lines: PlanLine[];
  label: (site: Station) => string;
  create: boolean;
  close: () => void;
  reload: () => void;
};

export function PlanEditor({ lines, label, create, close, reload }: EditorProps) {
  const { station, month } = useStation();
  const [id, choose] = useState(lines.find((line) => line.site.id === station.id)?.site.id ?? lines[0].site.id);
  const candidates = lines.filter((line) => line.site.id === id);
  const [kind, setKind] = useState<string>(candidates[0].kind);
  const line = candidates.find((item) => item.kind === kind) ?? candidates[0];
  const periods = line.months.filter((item) => (item.kwh === null) === create);
  const [period, setPeriod] = useState(month);
  const selected = periods.find((item) => item.month === period) ?? periods[0];
  const [locked, setLocked] = useState(false);
  const [edited, setEdited] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <DialogContent
        onInteractOutside={(event) => {
          if (edited) event.preventDefault();
        }}
        showCloseButton={!locked}
        className="max-h-[90dvh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{create ? "新增" : "修改"}发电计划</DialogTitle>
          <DialogDescription>
            {line.year} 年 · 每次保存一个月份。{create ? "仅列可新增的类型与空缺月份。" : "仅列已有计划的月份。"}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          电站名称
          <Choice
            disabled={locked || edited || !create}
            label="计划电站"
            value={id}
            options={Object.fromEntries(lines.map(({ site }) => [site.id, label(site)]))}
            change={choose}
          />
          类型
          <Choice
            disabled={locked || edited || !create}
            label="计划类型"
            value={line.kind}
            options={Object.fromEntries(candidates.map((l) => [l.kind, planTypes[l.kind]]))}
            change={setKind}
          />
          月份
          <Choice
            disabled={locked || edited}
            label="计划月份"
            value={selected.month}
            options={Object.fromEntries(periods.map((m) => [m.month, m.month]))}
            change={setPeriod}
          />
        </div>
        <MonthForm
          key={JSON.stringify([id, line.kind, selected.month])}
          line={line}
          selected={selected}
          lock={setLocked}
          onEdit={setEdited}
          close={close}
          reload={reload}
        />
      </DialogContent>
    </Dialog>
  );
}

function MonthForm({
  line,
  selected,
  lock,
  onEdit,
  close,
  reload,
}: {
  line: PlanLine;
  selected: PlanLine["months"][number];
  lock: (busy: boolean) => void;
  onEdit: (dirty: boolean) => void;
  close: () => void;
  reload: () => void;
}) {
  const { role } = useStation();
  const { site, kind } = line;
  const { month, kwh } = selected;
  const generation = kind === "generation";
  const source = useResource<GenerationMonth>(
    role,
    generation ? stationPath(site.id, `generation?month=${month}`) : null,
  );
  const current = source.data;
  const version = generation ? current?.planVersion : (selected.version ?? 0);
  const initial = decimal(kwh, "万 kWh");
  const [value, change] = useState(initial);
  const [reason, explain] = useState("");
  const { busy, failure, execute } = useOperation();
  const next = parseReading(value, "万 kWh");
  const dirty = value !== initial || !!reason;
  useScopeChangeNotice(dirty || busy ? "请先保存或取消当前月计划。" : undefined, { navigation: true, month: true });
  if (generation && current === undefined) return <Pending {...source} />;
  if (
    version === undefined ||
    !Number.isSafeInteger(version) ||
    (kwh === null ? version !== 0 : version < 1) ||
    (generation && (current?.stationId !== site.id || current.month !== month || current.planKwh !== kwh))
  )
    return <Pending error="计划已变化，请重新加载年度列表。" reload={reload} />;
  const ready = role === "operator" && next != null && next !== kwh && !!reason.trim() && !busy && !failure?.conflict;
  function save() {
    if (!ready || version === undefined) return;
    lock(true);
    const body = { kwh: next, version, reason: reason.trim() };
    const path = stationPath(site.id, `${generation ? "generation" : "metering"}/plans/${month}`);
    void execute(
      async (signal) => {
        if (generation) {
          const saved = await jsonRequest<GenerationMonth | null>(role, path, signal, { method: "PUT", body });
          if (
            saved?.stationId === site.id &&
            saved.month === month &&
            saved.planVersion === version + 1 &&
            saved.planKwh === next
          )
            return;
        } else {
          const saved = await jsonRequest<{ stationId: string; period: string; version: number; kwh: number } | null>(
            role,
            path,
            signal,
            { method: kwh === null ? "POST" : "PUT", body },
          );
          if (
            saved?.stationId === site.id &&
            saved.period === month &&
            saved.version === version + 1 &&
            saved.kwh === next
          )
            return;
        }
        throw new ApiError("保存回执与计划不符，请刷新后核对。", 409);
      },
      () => {
        toast.success(`${month} ${planTypes[kind]}已保存`);
        reload();
      },
    ).finally(() => lock(false));
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="plan-value">{planTypes[kind]}（万kWh）</Label>
        <Input
          id="plan-value"
          value={value}
          inputMode="decimal"
          required
          disabled={busy}
          onChange={(e) => {
            change(e.target.value);
            onEdit(e.target.value !== initial || !!reason);
          }}
          aria-invalid={next === undefined}
        />
        <p className="text-muted-foreground text-xs">
          {kwh === null ? "未建立" : `原计划 ${initial} 万kWh · V${version}`} · 0 至 100000，最多四位小数
        </p>
      </div>
      <Label htmlFor="plan-reason">新增依据或修改原因</Label>
      <Textarea
        id="plan-reason"
        value={reason}
        maxLength={1000}
        required
        disabled={busy}
        onChange={(e) => {
          explain(e.target.value);
          onEdit(value !== initial || !!e.target.value);
        }}
      />
      <Failure failure={failure} onRefresh={reload} />
      <DialogFooter>
        <Button type="button" disabled={busy} variant="outline" onClick={close}>
          取消
        </Button>
        <Button disabled={!ready} type="submit">
          {busy ? "正在保存…" : "保存"}
        </Button>
      </DialogFooter>
    </form>
  );
}
