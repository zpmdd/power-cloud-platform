import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import type { HistoricalResult } from "./defects";
import { Choice } from "./fields";

export const emptyResult: HistoricalResult = { qualified: null, completedLate: null, sourceNote: "" };

const fields = [
  { key: "qualified", label: "合格结果", yes: "合格", no: "不合格" },
  { key: "completedLate", label: "是否逾期完成", yes: "是", no: "否" },
] as const;
const notice = "仅限本机虚构原始资料，无现场或审批效力。";

export function HistoricalResultNote({ value }: { value: HistoricalResult }) {
  return (
    <div className="bg-muted/40 mt-2 space-y-1 rounded-md p-2 text-xs leading-relaxed">
      <strong>历史资料摘录</strong>
      <p>
        {fields
          .map(({ key, label, yes, no }) => {
            if (typeof value[key] !== "boolean") return `${label} 未登记`;
            return `${label} ${value[key] ? yes : no}`;
          })
          .join(" · ")}
      </p>
      <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">来源说明 {value.sourceNote}</p>
      <p className="text-muted-foreground">{notice}</p>
    </div>
  );
}

export function HistoricalResultFields({
  value,
  onChange,
  disabled,
}: {
  value: HistoricalResult;
  onChange: (next: HistoricalResult) => void;
  disabled: boolean;
}) {
  return (
    <details className="bg-background space-y-2 rounded-md border p-3">
      <summary className="cursor-pointer font-medium">补录虚构历史资料（选填）</summary>
      <p className="text-muted-foreground text-xs leading-relaxed">
        {notice}
        只抄录原件明确记载的两项结果，未载明的选“未登记”。本轮以最近一次摘录为准，两项一并更新。退回后须重新登记，旧版仍可回看。
      </p>
      <div className="grid gap-3 @sm:grid-cols-2">
        {fields.map(({ key, label, yes, no }) => (
          <div className="min-w-0 space-y-1" key={key}>
            <Label htmlFor={key}>{label}</Label>
            <Choice
              id={key}
              label={label}
              required
              disabled={disabled}
              value={String(value[key])}
              options={[
                { id: "null", name: "未登记" },
                { id: "true", name: yes },
                { id: "false", name: no },
              ]}
              onChange={(next) =>
                onChange({ ...value, [key]: next === "true" || next === "false" ? next === "true" : null })
              }
            />
          </div>
        ))}
      </div>
      <Label htmlFor="defect-source-note">虚构原始资料来源说明（补录时必填）</Label>
      <Textarea
        id="defect-source-note"
        value={value.sourceNote}
        disabled={disabled}
        maxLength={1000}
        placeholder="请注明虚构原件及对应条目，勿填实际资料"
        onChange={(event) => onChange({ ...value, sourceNote: event.target.value })}
      />
    </details>
  );
}
