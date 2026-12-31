import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trimFormText } from "@/lib/service-text";

import type { DepartmentMark, OrderDetail as Detail, HistoricalResult } from "./defects";
import { Choice } from "./fields";

type Draft = HistoricalResult & { departmentMark?: boolean | null };
export const emptyResult: Draft = { qualified: null, completedLate: null, sourceNote: "" };

export function progressExtract({ qualified, completedLate, departmentMark, sourceNote }: Draft) {
  // 只摘录部门标记时，不发送一对空结果覆盖已有的合格与逾期记录。
  const includeResults = qualified !== null || completedLate !== null || (departmentMark === undefined && !!sourceNote);
  const source = trimFormText(sourceNote);
  return {
    historicalResult: includeResults ? { qualified, completedLate, sourceNote: source } : undefined,
    departmentMark: departmentMark === undefined ? undefined : { value: departmentMark, sourceNote: source },
  };
}

function markText(mark?: DepartmentMark) {
  if (typeof mark?.value !== "boolean") return "—";
  return mark.value ? "是" : "否";
}

export function departmentMarkText(history?: Detail["history"]) {
  const latest = history?.findLast(
    (step) => step.action === "return" || (step.action === "progress" && step.departmentMark),
  );
  return markText(latest?.action === "progress" ? latest.departmentMark : undefined);
}

const fields = [
  { key: "qualified", label: "合格结果", yes: "合格", no: "不合格" },
  { key: "completedLate", label: "是否逾期完成", yes: "是", no: "否" },
] as const;
const notice = "仅限本机虚构原始资料，无现场或审批效力。";
const markNotice = "部门标记只按原单字面摘录，原字段全称和含义待确认。";

export function HistoricalResultNote({ value, mark }: { value?: HistoricalResult; mark?: DepartmentMark }) {
  return (
    <div className="bg-muted/40 mt-2 space-y-1 rounded-md p-2 text-xs leading-relaxed">
      <strong>历史资料摘录</strong>
      {value && (
        <p>
          {fields
            .map(({ key, label, yes, no }) => {
              if (typeof value[key] !== "boolean") return `${label} 未登记`;
              return `${label} ${value[key] ? yes : no}`;
            })
            .join(" · ")}
        </p>
      )}
      {value && <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">来源说明 {value.sourceNote}</p>}
      {mark && <p>部门标记（原单） {markText(mark)}</p>}
      {mark && mark.sourceNote !== value?.sourceNote && (
        <p className="wrap-anywhere whitespace-pre-wrap">标记来源说明 {mark.sourceNote}</p>
      )}
      <p className="text-muted-foreground">
        {notice}
        {mark && markNotice}
      </p>
    </div>
  );
}

export function HistoricalResultFields({
  value,
  onChange,
  disabled,
  missingSource,
}: {
  value: Draft;
  onChange: (next: Draft) => void;
  disabled: boolean;
  missingSource?: boolean;
}) {
  return (
    <details className="bg-background space-y-3 rounded-md border p-3">
      <summary className="cursor-pointer font-medium">补录虚构历史资料（选填）</summary>
      <p className="text-muted-foreground text-sm leading-relaxed">
        {notice}
        合格和逾期同步更新，单记部门标记不影响两项结果。以本轮最新摘录为准，退回后须重录，旧版保留。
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
      <div className="space-y-1">
        <Label htmlFor="defect-department-mark">部门标记（原单）</Label>
        <Choice
          id="defect-department-mark"
          label="部门标记（原单）"
          required
          disabled={disabled}
          value={value.departmentMark === undefined ? "skip" : String(value.departmentMark)}
          options={[
            { id: "skip", name: "本次不摘录" },
            { id: "true", name: "是" },
            { id: "false", name: "否" },
            { id: "null", name: "未登记" },
          ]}
          onChange={(next) => {
            const mark = next === "true" || next === "false" ? next === "true" : null;
            onChange({ ...value, departmentMark: next === "skip" ? undefined : mark });
          }}
        />
        <p className="text-muted-foreground text-sm">{markNotice}“本次不摘录”保留原值，“未登记”记为“—”。</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="defect-source-note">来源说明（补录时必填）</Label>
        <Textarea
          id="defect-source-note"
          aria-invalid={missingSource}
          aria-describedby={missingSource ? "defect-source-error" : undefined}
          value={value.sourceNote}
          disabled={disabled}
          maxLength={1000}
          placeholder="请注明虚构原件及对应条目，勿填实际资料"
          onChange={(event) => onChange({ ...value, sourceNote: event.target.value })}
        />
      </div>
    </details>
  );
}
