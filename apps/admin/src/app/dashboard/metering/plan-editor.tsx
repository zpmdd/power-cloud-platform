import { type ComponentProps, useState } from "react";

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
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import type { GenerationMonth } from "../daily/generation-dialog";
import { Choice } from "./controls";
import { amount, decimal, parseReading } from "./metering";
import { PlanChangeForm, planKwhText, usePlanDialog } from "./plan-change";
import { PlanVersions } from "./plan-detail";
import { type PlanLine, planTypes } from "./plan-rows";
import { type PlanCheck, planMode, usePlanMonth, usePlanTrace } from "./plan-trace";

type EditorProps = {
  lines: PlanLine[];
  label: (site: Station) => string;
  mode: "add" | "edit" | "withdraw" | "history";
  check: PlanCheck;
  close: () => void;
  reload: () => void;
};

type PlanFieldProps = Omit<ComponentProps<typeof Choice>, "id" | "label"> & {
  field: "station" | "kind";
  fixed: boolean;
};

export function PlanField({ field, fixed, ...choice }: PlanFieldProps) {
  const id = `plan-${field}`;
  const label = field === "station" ? "计划电站" : "计划类型";
  return (
    <>
      <Label htmlFor={id}>{field === "station" ? "电站名称" : label}</Label>
      {fixed ? (
        <output
          id={id}
          aria-label={label}
          className="min-h-8 min-w-0 content-center px-2.5 wrap-anywhere whitespace-pre-wrap"
        >
          {choice.options[choice.value]}
        </output>
      ) : (
        <Choice id={id} label={label} {...choice} />
      )}
    </>
  );
}

export function PlanEditor({ lines, label, mode, close, reload, check }: EditorProps) {
  const create = mode === "add";
  const history = mode === "history";
  const withdraw = mode === "withdraw";
  const fixed = withdraw || mode === "edit";
  const { station, month } = useStation();
  const [id, choose] = useState(lines.find((line) => line.site.id === station.id)?.site.id ?? lines[0].site.id);
  const candidates = lines.filter((line) => line.site.id === id);
  const [kind, setKind] = useState<string>(candidates[0].kind);
  const line = candidates.find((item) => item.kind === kind) ?? candidates[0];
  const periods = line.months.filter((item) => history || (item.kwh === null) === create);
  const [period, setPeriod] = useState(withdraw || history ? "*" : month);
  const selected = periods.find((item) => item.month === period) ?? (withdraw || history ? undefined : periods[0]);
  const guard = usePlanDialog(close, reload);
  const { locked, edited, cancel } = guard;
  const titles = { add: "新增月计划", edit: "修改月计划", withdraw: "撤回误录的月计划", history: "原月计划历史" };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        onInteractOutside={(event) => {
          if (edited) event.preventDefault();
        }}
        showCloseButton={!locked}
        className="wrap-anywhere sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{titles[mode]}</DialogTitle>
          <DialogDescription>
            {line.year} 年 · 电站编号 {id}
            {history && " · 含已撤回月份"}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 items-center gap-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-3 [&_button]:w-full">
          <PlanField
            field="station"
            fixed={fixed}
            disabled={locked || edited}
            value={id}
            options={Object.fromEntries(lines.map(({ site }) => [site.id, label(site)]))}
            change={(id) => {
              choose(id);
              if (history) setPeriod("*");
            }}
          />
          <PlanField
            field="kind"
            fixed={fixed}
            disabled={locked || edited}
            value={line.kind}
            options={Object.fromEntries(candidates.map((l) => [l.kind, planTypes[l.kind]]))}
            change={(kind) => {
              setKind(kind);
              if (history) setPeriod("*");
            }}
          />
          <Label htmlFor="plan-month">{create ? "空缺月份" : "计划月份"}</Label>
          <div className="min-w-0 [&_button]:h-auto! [&_button]:min-h-8 [&_button]:py-1 [&_button]:text-left [&_button]:whitespace-normal [&_button_[data-slot=select-value]]:line-clamp-none">
            <Choice
              id="plan-month"
              disabled={locked || edited}
              label="计划月份"
              value={selected?.month ?? "*"}
              options={{
                ...(withdraw || history ? { "*": "请选择月份" } : {}),
                ...Object.fromEntries(
                  periods.map((m) => [m.month, withdraw ? `${m.month} · ${planKwhText(m.kwh)}` : m.month]),
                ),
              }}
              change={setPeriod}
            />
          </div>
        </div>
        {(history || withdraw || create) && line.annualNote && (
          <details className="text-sm wrap-anywhere" key={`${id}-${line.kind}`}>
            <summary className="cursor-pointer">年度备注 · V{line.annualNote.version}</summary>
            <p className="pt-2 whitespace-pre-wrap">{line.annualNote.note ?? "未填写"}</p>
          </details>
        )}
        {selected && (
          <MonthForm
            key={JSON.stringify([id, line.kind, selected.month])}
            line={line}
            selected={selected}
            guard={guard}
            mode={mode}
            check={check}
          />
        )}
        {(history || !selected) && (
          <DialogFooter>
            <Button variant="outline" onClick={cancel}>
              关闭
            </Button>
          </DialogFooter>
        )}
        {guard.discardDialog}
      </DialogContent>
    </Dialog>
  );
}

function MonthForm({
  line,
  selected,
  guard,
  mode,
  check,
}: {
  line: PlanLine;
  selected: PlanLine["months"][number];
  guard: ReturnType<typeof usePlanDialog>;
  mode: EditorProps["mode"];
  check: PlanCheck;
}) {
  const { site, kind } = line;
  const { month, kwh } = selected;
  const lookup = usePlanTrace(site.id, kind, mode === "edit" ? undefined : month);
  const { trace, legacy } = lookup;
  const read = kind === "generation" || mode === "withdraw" || mode === "history" || !!trace?.latestVersion;
  const source = usePlanMonth({ stationId: site.id, source: kind, period: month }, read);
  if (read && !source.current) return <Pending {...source} />;
  if (mode !== "edit" && !legacy && !trace) return <Pending {...lookup} />;
  const version = read ? (source.current?.version ?? 0) : (selected.version ?? 0);
  if (
    !Number.isSafeInteger(version) ||
    (kwh === null ? version !== 0 : version < 1) ||
    (selected.version !== null && version !== selected.version) ||
    (read && source.current?.kwh !== kwh) ||
    (trace && (trace.activeKwh !== kwh || trace.activeVersion !== (version || null)))
  )
    return <Pending error="计划已变化，请重新加载年度列表。" reload={guard.refresh} />;
  if (mode === "withdraw" || mode === "history" || (mode === "add" && trace && planMode(trace) !== "initial")) {
    if (!trace) return <p>当前服务未提供原月留痕，请刷新列表。</p>;
    if (mode === "history")
      return planMode(trace) === "initial" ? <p>本月从未填报。</p> : <PlanVersions history={trace} unit="kWh" />;
    if (planMode(trace) !== (mode === "withdraw" ? "withdraw" : "reentry"))
      return (
        <>
          <p className="text-sm">无法核实完整人工计划依据，仅保留原有操作。</p>
          <PlanVersions history={trace} unit="kWh" />
          <DialogFooter>
            <Button variant="outline" onClick={guard.cancel}>
              关闭
            </Button>
          </DialogFooter>
        </>
      );
    return <PlanChangeForm trace={trace} line={line} unit="万 kWh" guard={guard} check={check} />;
  }
  return <OrdinaryForm line={line} month={month} kwh={kwh} version={version} guard={guard} initialEntry={!!trace} />;
}

function OrdinaryForm({
  line,
  month,
  kwh,
  version,
  guard,
  initialEntry,
}: {
  line: PlanLine;
  month: string;
  kwh: number | null;
  version: number;
  guard: ReturnType<typeof usePlanDialog>;
  initialEntry: boolean;
}) {
  const { role } = useStation();
  const { kind, site } = line;
  const { lock, onEdit, cancel, refresh, reload } = guard;
  const generation = kind === "generation";
  const initial = decimal(kwh, "万 kWh");
  const [value, change] = useState(initial);
  const [reason, explain] = useState("");
  const { busy, failure, execute } = useOperation();
  const next = parseReading(value, "万 kWh");
  const ready = role === "operator" && next != null && next !== kwh && !!reason.trim() && !busy && !failure?.conflict;
  function save() {
    if (!ready) return;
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
        <Label htmlFor="plan-value">
          {planTypes[kind]}（万 kWh）{initialEntry && " · 初填"}
        </Label>
        <Input
          id="plan-value"
          placeholder="0 至 100000，最多四位小数"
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
        {next === undefined && <p className="text-destructive text-sm">请输入 0 至 100000 的电量，最多四位小数。</p>}
        {kwh !== null && (
          <p className="text-muted-foreground text-sm">
            原计划 <span className="whitespace-nowrap">{amount(kwh, "万 kWh")} 万 kWh</span> · V{version}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="plan-reason">{kwh === null ? "新增依据" : "修改原因"}</Label>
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
      </div>
      <Failure failure={failure} onRefresh={refresh} />
      <DialogFooter>
        <Button type="button" disabled={busy} variant="outline" onClick={cancel}>
          取消
        </Button>
        <Button disabled={!ready} type="submit">
          {busy ? "正在保存…" : "保存"}
        </Button>
      </DialogFooter>
    </form>
  );
}
