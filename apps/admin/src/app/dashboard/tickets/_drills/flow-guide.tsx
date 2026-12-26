import { roles } from "@/lib/power";

import { type Action, type Flow, states, steps } from "./records";

// 退回和重送可重复发生，单独核对，不能用版本数推算主流程进度。
const milestones: Action[] = ["fill", "approve", "issue", "permit", "execute", "finish", "archive"];

export function FlowGuide({ row, actions }: { row: Flow; actions?: Action[] }) {
  const next = actions?.length
    ? actions.map((action) => steps[action])
    : Object.values(steps).filter((step) => step.from === row.status);
  const history = row.history.map((event) => event.action);
  const returned = history.filter((action) => action === "return").length;
  const resubmitted = history.filter((action) => action === "resubmit").length;
  const done = milestones.filter((action) => history.includes(action));
  const remaining = milestones.filter((action) => !history.includes(action));

  return (
    <section aria-label="演练流转指引" className="space-y-1 pt-1 text-xs leading-relaxed">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <p className="text-sm font-medium">
          当前 · {states[row.status]} · V{row.version}
        </p>
        {!actions?.length && <span className="text-muted-foreground">{actions ? "当前身份仅可查阅" : "只读回查"}</span>}
      </div>
      {next.length ? (
        <p className="text-sm font-medium text-(--series-primary)">
          下一步 · {roles[next[0].role].name} · {next.map((step) => step.label).join(" 或 ")}
        </p>
      ) : (
        <p>演练已结束，无待办，仅保存流程回执。</p>
      )}
      {returned > 0 && (
        <p>
          {steps.return.label} {returned} 次 · {steps.resubmit.label} {resubmitted} 次
          {returned > resubmitted && " · 本轮待重送"}
        </p>
      )}
      <p>已完成　{done.map((action) => steps[action].label).join(" → ")}</p>
      {remaining.length > 0 && (
        <p className="text-muted-foreground">未完成　{remaining.map((action) => steps[action].label).join(" → ")}</p>
      )}
    </section>
  );
}
