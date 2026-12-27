import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trimFormText } from "@/lib/service-text";

import { amount, type DailyDetails, decimal, parseReading, type Reading, type Unit } from "./metering";

type DetailKey = keyof DailyDetails;
const detailLabels = {
  weather: "天气情况",
  irradiationMethod: "总辐射量计量方式",
  irradiationMJPerM2: "日总辐射量（MJ/m²）",
  averageWindMs: "日平均风速（m/s）",
  peakLoadMW: "日最高负荷（MW）",
  externalLossKwh: "日外部原因及计划检修损失电量",
  onDuty: "出勤人员",
  brief: "日生产简报",
  note: "备注",
} satisfies Record<DetailKey, string>;
export const detailKeys = Object.keys(detailLabels) as DetailKey[];
const textSizes = { weather: 100, irradiationMethod: 100, onDuty: 500, brief: 1000, note: 1000 };
export function detailLabel(field: DetailKey, unit: Unit) {
  return field === "externalLossKwh" ? `${detailLabels[field]}（${unit}）` : detailLabels[field];
}

export function detailText(details: DailyDetails | null | undefined, key: DetailKey, unit: Unit) {
  if (key === "externalLossKwh") return amount(details?.externalLossKwh ?? null, unit);
  return String(details?.[key] ?? "") || "—";
}

export function detailInputs(details: DailyDetails | null | undefined, unit: Unit) {
  return Object.fromEntries(
    detailKeys.map((key) => [
      key,
      key === "externalLossKwh" ? decimal(details?.externalLossKwh ?? null, unit) : String(details?.[key] ?? ""),
    ]),
  ) as Record<DetailKey, string>;
}

// 只提交用户改过的项，主动清空时提交 null。旧日报未提供的字段不回填。
export function detailPatch(inputs: Record<DetailKey, string>, before: DailyDetails | null | undefined, unit: Unit) {
  const patch: DailyDetails = {};
  const errors: Partial<Record<DetailKey, string>> = {};
  const original = detailInputs(before, unit);
  for (const key of detailKeys) {
    if (inputs[key] === original[key]) continue;
    const value = trimFormText(inputs[key]);
    if (key === "externalLossKwh") {
      const kwh = parseReading(value, unit);
      if (kwh === undefined)
        errors[key] = unit === "万 kWh" ? "请输入 0 至 100000，最多四位小数。" : "请输入 0 至 1000000000 的整数。";
      else if (kwh !== (before?.[key] ?? null)) patch[key] = kwh;
    } else if (key === "irradiationMJPerM2" || key === "averageWindMs" || key === "peakLoadMW") {
      const reading = value ? Number(value) : null;
      if (value && (!/^\d+(?:\.\d{1,6})?$/.test(value) || !Number.isFinite(reading)))
        errors[key] = "请填写非负数，最多六位小数。";
      else if (reading !== (before?.[key] ?? null)) patch[key] = reading;
    } else {
      if (Array.from(value).length > textSizes[key]) errors[key] = `最多 ${textSizes[key]} 字。`;
      else if (value !== (before?.[key] ?? "")) patch[key] = value || null;
    }
  }
  return { patch, errors };
}

export function DetailFields({
  inputs,
  change,
  errors,
  unit,
  disabled,
}: {
  inputs: Record<DetailKey, string>;
  change: (value: Record<DetailKey, string>) => void;
  errors: Partial<Record<DetailKey, string>>;
  unit: Unit;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 border-t pt-4 sm:grid-cols-2">
      <legend className="pr-3 text-sm font-medium">当日生产情况</legend>
      {detailKeys.map((key) => {
        const long = key === "brief" || key === "note" || key === "onDuty";
        const id = `daily-detail-${key}`;
        const props = {
          id,
          value: inputs[key],
          "aria-invalid": !!errors[key],
          onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            change({ ...inputs, [key]: event.target.value }),
        };
        return (
          <div key={key} className={long ? "space-y-1.5 sm:col-span-2" : "space-y-1.5"}>
            <Label htmlFor={id}>{detailLabel(key, unit)}</Label>
            {long ? (
              <Textarea
                {...props}
                rows={key === "brief" ? 4 : 2}
                placeholder={`选填，最多 ${textSizes[key]} 字，仅填虚构内容`}
              />
            ) : (
              <Input {...props} inputMode={key in textSizes ? "text" : "decimal"} placeholder="选填" />
            )}
            {errors[key] && <p className="text-destructive text-xs">{errors[key]}</p>}
          </div>
        );
      })}
    </fieldset>
  );
}

export function limitedLabel(value: boolean | null) {
  if (value === null) return "未填";
  return value ? "是" : "否";
}

export function DailyValues({ day, stationName, unit }: { day: Reading; stationName: string; unit: Unit }) {
  const field = (key: DetailKey) => [detailLabel(key, unit), detailText(day.details, key, unit)];
  const rows = [
    ["电站名称", stationName],
    ["填报日期", day.date],
    field("weather"),
    field("irradiationMethod"),
    field("irradiationMJPerM2"),
    field("averageWindMs"),
    [`日发电量（${unit}）`, amount(day.generationKwh, unit)],
    [`日上网电量（${unit}）`, amount(day.exportKwh, unit)],
    [`日下网电量（${unit}）`, amount(day.importKwh, unit)],
    [`综合厂用电量（${unit}）`, amount(day.auxiliaryKwh, unit)],
    field("peakLoadMW"),
    [`限电量（${unit}）`, amount(day.curtailedKwh, unit)],
    [`故障损失电量（${unit}）`, amount(day.faultLossKwh, unit)],
    field("externalLossKwh"),
  ];
  const wide = [field("onDuty"), ["是否限电", limitedLabel(day.limited)], field("brief"), field("note")];
  return (
    <dl className="bg-border grid gap-px overflow-hidden rounded-lg border text-sm sm:grid-cols-2">
      {[...rows, ...wide].map(([label, value], index) => (
        <div
          key={label}
          className={`bg-background grid min-w-0 grid-cols-[minmax(0,9rem)_1fr] gap-3 px-3 py-2 ${index >= rows.length ? "sm:col-span-2" : ""}`}
        >
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
