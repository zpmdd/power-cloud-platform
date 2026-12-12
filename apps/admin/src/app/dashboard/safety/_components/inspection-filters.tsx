import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { Inspection } from "./safety";

const fields = ["unit", "inspector"] as const;
type Field = (typeof fields)[number];
const labels = { unit: "检查单位", inspector: "检查人" };

// 未选时不限，空串专指未填。名称只在展示时加引号。
export type InspectionFilters = Partial<Record<Field, string>>;

function fieldValue(row: Inspection, field: Field) {
  const value = row[field];
  return value?.trim() ? value : "";
}

function choiceText(field: Field, value?: string) {
  if (value === undefined) return `全部${labels[field]}`;
  return value ? `「${value}」` : `未填${labels[field]}`;
}

export function matchesInspection(row: Inspection, filters: InspectionFilters) {
  return fields.every((field) => filters[field] === undefined || filters[field] === fieldValue(row, field));
}

export function InspectionConditions({
  items,
  filters,
  change,
}: {
  items: Inspection[];
  filters: InspectionFilters;
  change: (next: InspectionFilters) => void;
}) {
  return fields.map((field) => {
    const options = [...new Set(items.map((row) => fieldValue(row, field)))].sort((a, b) =>
      a.localeCompare(b, "zh-CN"),
    );
    const selected = filters[field];
    const title = choiceText(field, selected);
    return (
      <div key={field} className="flex min-w-0 items-center gap-1.5">
        {selected && <span className="text-muted-foreground shrink-0 text-xs">{labels[field]}</span>}
        <Select
          value={selected === undefined ? "*" : `#${selected}`}
          onValueChange={(value) => change({ ...filters, [field]: value === "*" ? undefined : value.slice(1) })}
        >
          <SelectTrigger
            aria-label={labels[field]}
            title={title}
            className="max-w-52 min-w-0 *:data-[slot=select-value]:min-w-0"
          >
            <SelectValue>
              <span className="truncate whitespace-pre">{title}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
            <SelectItem value="*" title={choiceText(field)}>
              {choiceText(field)}
            </SelectItem>
            {options.map((value) => {
              const label = choiceText(field, value);
              return (
                <SelectItem
                  key={value}
                  value={`#${value}`}
                  textValue={value || label}
                  title={label}
                  className="wrap-anywhere whitespace-pre-wrap"
                >
                  {label}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>
    );
  });
}
