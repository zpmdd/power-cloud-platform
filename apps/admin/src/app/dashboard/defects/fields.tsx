import { cn } from "cn";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { type Status, statuses } from "./defects";

type Option = { id: string; name: string; textValue?: string };

// 只在当前筛选保留报缺时的原值，不带入新报缺或类别维护。
export function withHistory(options: Option[], value: string): Option[] {
  if (!value || options.some((entry) => entry.id === value)) return options;
  return [...options, { id: value, name: `历史值「${value}」` }];
}

export function Choice({
  label,
  value,
  onChange,
  options,
  required,
  disabled,
  id,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  required?: boolean;
  disabled?: boolean;
  id?: string;
}) {
  const all = `全部${label}`;
  // 原始业务值也可以叫 all。
  let allValue = "all";
  while (options.some((option) => option.id === allValue)) allValue = `_${allValue}`;
  const selected = value || required ? options.find((item) => item.id === value)?.name : all;
  return (
    <Select
      value={value || (required ? "" : allValue)}
      onValueChange={(next) => onChange(next === allValue ? "" : next)}
      disabled={disabled}
      required={required}
    >
      <SelectTrigger className="w-full min-w-0 whitespace-pre" aria-label={label} id={id} title={selected}>
        <SelectValue placeholder={`请选择${label}`} />
      </SelectTrigger>
      <SelectContent position="popper">
        {!required && (
          <SelectItem value={allValue} title={all}>
            {all}
          </SelectItem>
        )}
        {options.map((option) => (
          <SelectItem
            key={option.id}
            value={option.id}
            title={option.name}
            textValue={option.textValue}
            className="max-w-[min(28rem,calc(100vw-2rem))] [overflow-wrap:anywhere] whitespace-pre-wrap"
          >
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export const optionsFor = (names: Record<string, string>) => Object.entries(names).map(([id, name]) => ({ id, name }));

const tones = {
  reported: "bg-blue-500/10 text-(--series-primary)",
  submitted: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  archived: "bg-teal-500/10 text-(--series-secondary)",
};

export function StatusLabel({ status }: { status: Status }) {
  if (!Object.hasOwn(statuses, status)) return <span className="text-muted-foreground text-xs">状态不明</span>;
  return (
    <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium", tones[status])}>
      {statuses[status]}
    </span>
  );
}
