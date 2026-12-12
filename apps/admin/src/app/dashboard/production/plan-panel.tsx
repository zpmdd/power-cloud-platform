import { useState } from "react";

import { ChevronRight, Send } from "lucide-react";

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
import { useOperation } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { Filter, SearchField } from "./filters";
import { assignTask, datesFor, type Item, type Plan, type ProductionTask } from "./production";

type Callbacks = { saved: (task: ProductionTask) => void; refresh: () => void };

function monthsOf(plan: Plan) {
  return plan.months.length === 12 ? "每月" : `${plan.months.join("、")} 月`;
}

function instruction(item: Item) {
  if (item.type === "integer") return `整数 · ${item.min} 至 ${item.max}`;
  if (item.type === "choice") return `单选 · ${item.options.join(" / ")}`;
  return "文本 · 最多 1,000 字";
}

export function PlanPanel({ plans, saved, refresh }: { plans: Plan[] } & Callbacks) {
  const { role } = useStation();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState("");
  const [assign, setAssign] = useState(false);
  const matches = plans.filter(
    (plan) =>
      (!category || plan.category === category) &&
      (plan.name.includes(query.trim()) || plan.title.includes(query.trim())),
  );
  const plan = matches.find((row) => row.id === selected) ?? matches[0];
  if (!plans.length)
    return (
      <div className="panel">
        <Empty>本站暂无生产方案</Empty>
      </div>
    );

  return (
    <div className="panel grid overflow-hidden @3xl:grid-cols-[minmax(19rem,2fr)_3fr]">
      <section className="min-w-0 border-b @3xl:border-r @3xl:border-b-0">
        <div className="space-y-3 p-4 @xl:p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="panel-title">生产计划方案</h2>
            <span className="text-muted-foreground text-xs">{matches.length} 个方案</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <SearchField value={query} change={setQuery} />
            <Filter
              label="类别"
              value={category}
              change={setCategory}
              options={Object.fromEntries(plans.map((row) => [row.category, row.category]))}
            />
          </div>
        </div>
        <div className="divide-y border-t">
          {matches.map((row) => (
            <button
              key={row.id}
              type="button"
              aria-pressed={row.id === plan.id}
              onClick={() => setSelected(row.id)}
              className="hover:bg-muted/50 flex w-full items-center justify-between gap-3 border-l-2 border-transparent px-4 py-3.5 text-left transition-colors focus-visible:-outline-offset-2 aria-pressed:border-(--series-primary) aria-pressed:bg-(--series-primary)/5 @xl:px-5"
            >
              <span className="space-y-1">
                <span className="block font-medium">{row.name}</span>
                <span className="text-muted-foreground block text-xs">
                  {row.category} · {row.cycle} · {row.items.length} 个执行项
                </span>
              </span>
              <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
            </button>
          ))}
        </div>
        {!plan && (
          <Empty>
            没有匹配的生产方案
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCategory("");
                setQuery("");
              }}
            >
              重置筛选
            </Button>
          </Empty>
        )}
      </section>
      {plan && (
        <section className="min-w-0 space-y-5 p-4 @xl:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="panel-title">{plan.title}</h2>
              <p className="text-muted-foreground text-xs leading-5">
                {plan.name} · {plan.cycle} · {monthsOf(plan)}执行
              </p>
            </div>
            {role === "operator" && (
              <Button disabled={!plan.items.length} onClick={() => setAssign(true)}>
                <Send />
                下达生产任务
              </Button>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium">工作任务执行项</h3>
            <ol className="divide-y border-y">
              {plan.items.map((item, index) => (
                <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span>{item.label}</span>
                  <span className="text-muted-foreground ml-auto text-xs">{instruction(item)}</span>
                </li>
              ))}
            </ol>
            {!plan.items.length && <Empty>方案缺少执行项，暂时无法下达。</Empty>}
          </div>
          {assign && <AssignDialog plan={plan} saved={saved} refresh={refresh} close={() => setAssign(false)} />}
        </section>
      )}
    </div>
  );
}

function AssignDialog({ plan, close, saved, refresh }: { plan: Plan; close: () => void } & Callbacks) {
  const { station, role, month } = useStation();
  const { busy, failure, execute } = useOperation();
  const [{ startDate, endDate }, setDates] = useState(() => datesFor(month));
  const wrongMonth = startDate && !plan.months.includes(Number(startDate.slice(5, 7)));
  const reversed = startDate && endDate && endDate < startDate;
  const valid = startDate && endDate && !wrongMonth && !reversed && !busy && !failure?.conflict;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>下达生产任务</DialogTitle>
          <DialogDescription>
            {station.name} · {plan.name}
          </DialogDescription>
        </DialogHeader>
        <form
          id="production-assign"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || role !== "operator") return;
            void execute((signal) => assignTask(signal, role, plan, startDate, endDate), saved);
          }}
        >
          <div className="bg-muted/60 space-y-1 rounded-lg p-3">
            <p className="font-medium">{plan.title}</p>
            <p className="text-muted-foreground text-xs leading-5">
              {plan.items.map((item) => item.label).join("、")} · {monthsOf(plan)}执行
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor="production-start">计划开始日期</Label>
              <Input
                id="production-start"
                type="date"
                required
                min="1000-01-01"
                max="9999-12-31"
                value={startDate}
                aria-invalid={Boolean(wrongMonth)}
                disabled={busy}
                onChange={(event) => setDates({ startDate: event.target.value, endDate })}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="production-end">计划结束日期</Label>
              <Input
                id="production-end"
                type="date"
                required
                min={startDate || "1000-01-01"}
                max="9999-12-31"
                value={endDate}
                aria-invalid={Boolean(reversed)}
                disabled={busy}
                onChange={(event) => setDates({ startDate, endDate: event.target.value })}
              />
            </div>
          </div>
          {wrongMonth && (
            <p role="alert" className="text-destructive text-xs">
              请选择方案允许的开始月份（{monthsOf(plan)}）。
            </p>
          )}
          {reversed && (
            <p role="alert" className="text-destructive text-xs">
              结束日期不能早于开始日期。
            </p>
          )}
          <Failure failure={failure} onRefresh={refresh} />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={busy}>
            取消
          </Button>
          <Button type="submit" form="production-assign" disabled={!valid}>
            {busy ? "正在下达…" : "确认下达"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
