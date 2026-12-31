import { Info } from "lucide-react";

import { RowInfo } from "../organization/list-tools";
import { dispatchSummary } from "./dispatch-counts";
import type { PlanRow } from "./plan-data";

export function ExecutionScope() {
  return (
    <RowInfo label="全期执行口径" icon={<Info aria-hidden />}>
      <p>按电站累计本方案所有版本。计划数按周期填写，未填为「—」。</p>
      <p>派发含已核撤派。执行只计提交过的有效单，含归档，退回重提不重复。</p>
      <p>未分列时，有效、已核撤派和待核数均未知。旧版仅提供有效清单。原单待核时，历史留存数不能当作累计派发数。</p>
    </RowInfo>
  );
}

export function DispatchValue({ plan, detailed = false }: { plan: PlanRow; detailed?: boolean }) {
  const { issued, note, detail, breakdown } = dispatchSummary(plan);
  const summary = detail ?? (issued === 0 ? null : "明细未分列");
  return (
    <span className="inline-block max-w-full wrap-anywhere whitespace-normal tabular-nums" title={breakdown}>
      {issued}
      {detailed && typeof issued === "number" && " 单"}
      {note ? (
        <span className="block font-normal">{note}</span>
      ) : (
        detailed && summary && <span className="text-muted-foreground"> · {summary}</span>
      )}
    </span>
  );
}
