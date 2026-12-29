import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { ReportBasis } from "../reports/energy-chart";
import type { Original } from "./assessments";
import { decimalPattern, originalNumbers, originalUnits, validOriginalItemName } from "./original";

export function OriginalFields({
  data,
  change,
  disabled,
  allowItemName,
}: {
  data: Original;
  change: (data: Original) => void;
  disabled: boolean;
  allowItemName: boolean;
}) {
  const invalidName = !validOriginalItemName(data.itemName);
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2" disabled={disabled}>
      <legend className="max-w-full px-1 text-sm">
        原单数值（至少一项）
        <ReportBasis label="登记口径">
          <p>同站、同月、同单位按原单标识合并，标识留空则逐笔列出。</p>
          <p>原文保留正负号和尾零，整数最多 12 位，小数最多 4 位。总额单独登记，不推算净额。</p>
          {allowItemName && <p>项目名称留空时显示本笔台账考核项。</p>}
        </ReportBasis>
      </legend>
      <div className="space-y-1">
        <Label htmlFor="original-unit">原单考核单位</Label>
        <Select value={data.unit} required disabled={disabled} onValueChange={(unit) => change({ ...data, unit })}>
          <SelectTrigger className="w-full" id="original-unit">
            <SelectValue placeholder="选择单位" />
          </SelectTrigger>
          <SelectContent>
            {originalUnits.map((unit) => (
              <SelectItem key={unit} value={unit}>
                {unit}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="original-reference">原单标识（选填）</Label>
        <Input
          id="original-reference"
          maxLength={40}
          aria-invalid={data.reference !== data.reference?.trim()}
          placeholder="仅填虚构标识"
          value={data.reference ?? ""}
          onChange={(e) => change({ ...data, reference: e.target.value || undefined })}
        />
        {data.reference !== data.reference?.trim() && (
          <p className="text-destructive text-sm">请去掉标识前后的空格。</p>
        )}
      </div>
      {allowItemName && (
        <div className="space-y-1">
          <Label htmlFor="original-item-name">原单项目名称（选填）</Label>
          <Input
            id="original-item-name"
            value={data.itemName ?? ""}
            aria-invalid={invalidName}
            placeholder="本笔原文，最多 80 字"
            aria-describedby={invalidName ? "original-item-name-hint" : undefined}
            onChange={(event) => change({ ...data, itemName: event.target.value || undefined })}
          />
          {invalidName && (
            <p id="original-item-name-hint" className="text-destructive text-sm">
              请输入 1 至 80 字的单行可打印文字，首尾不能有空白。
            </p>
          )}
        </div>
      )}
      {(Object.keys(originalNumbers) as (keyof typeof originalNumbers)[]).map((key) => {
        const invalid = !!data[key] && !decimalPattern.test(data[key]);
        return (
          <div key={key} className="space-y-1">
            <Label htmlFor={`original-${key}`}>{originalNumbers[key]}</Label>
            <Input
              id={`original-${key}`}
              value={data[key] ?? ""}
              aria-invalid={invalid}
              onChange={(e) => change({ ...data, [key]: e.target.value || undefined })}
            />
            {invalid && <p className="text-destructive text-sm">请输入十进制数，整数最多 12 位，小数最多 4 位。</p>}
          </div>
        );
      })}
    </fieldset>
  );
}

export function AssessmentAmount({ amount, conflicting }: { amount?: string | number | null; conflicting?: boolean }) {
  if (conflicting) return "原单总额不一致，请逐笔核对";
  if (typeof amount === "string" && amount.startsWith("-") && /[1-9]/.test(amount))
    return <strong className="font-medium text-red-700 dark:text-red-300">{amount}</strong>;
  return amount ?? <span className="sr-only">未提供金额</span>;
}

export function OriginalDetails({ data }: { data: Original }) {
  return (
    <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm wrap-anywhere tabular-nums">
      <h3 className="font-medium">原单 · {data.reference ?? "单笔登记"}</h3>
      {data.itemName && <p className="whitespace-pre-wrap">原单项目名称　{data.itemName}</p>}
      <p>考核单位　{data.unit}</p>
      {(Object.keys(originalNumbers) as (keyof typeof originalNumbers)[]).map((key) => (
        <p key={key}>
          {originalNumbers[key]}　{key === "value" ? (data.value ?? "未提供") : <AssessmentAmount amount={data[key]} />}
        </p>
      ))}
    </div>
  );
}
