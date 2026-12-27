import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { Original } from "./assessments";
import type { Group } from "./group-rows";
import { decimalPattern, originalNumbers, originalUnits } from "./original";

export function OriginalFields({
  data,
  change,
  disabled,
}: {
  data: Original;
  change: (data: Original) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="space-y-3 rounded-lg border p-3" disabled={disabled}>
      <legend className="px-1 text-sm">原单数值</legend>
      <p className="text-muted-foreground text-xs">
        按原文填写，至少提供一项数值。保留正负号和尾零，整数最多十二位，小数最多四位。总额独立登记，不计算净额。
      </p>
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
          <p className="text-destructive text-xs">请去掉标识前后的空格。</p>
        )}
        <p className="text-muted-foreground text-xs">同站、同月、同单位的同一原单请填相同标识，留空则逐笔列出。</p>
      </div>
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
            {invalid && <p className="text-destructive text-xs">请填写普通十进制数，最多四位小数。</p>}
          </div>
        );
      })}
    </fieldset>
  );
}

export function OriginalListTotal({ total, conflicting }: Pick<Group, "total" | "conflicting">) {
  if (conflicting) return "原单总额不一致";
  if (total?.startsWith("-") && /[1-9]/.test(total))
    return <strong className="font-medium text-red-700 dark:text-red-300">{total}</strong>;
  return total ?? "未提供";
}

export function OriginalDetails({ data }: { data: Original }) {
  return (
    <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm wrap-anywhere tabular-nums">
      <h3 className="font-medium">原单 · {data.reference ?? "单笔登记"}</h3>
      <p>考核单位　{data.unit}</p>
      {(Object.keys(originalNumbers) as (keyof typeof originalNumbers)[]).map((key) => (
        <p key={key}>
          {originalNumbers[key]}　{data[key] ?? "未提供"}
        </p>
      ))}
      <p className="text-muted-foreground text-xs">按原文登记，独立于整数台账。结算规则待确认。</p>
    </div>
  );
}
