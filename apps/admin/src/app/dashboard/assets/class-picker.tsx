import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { ModelClass } from "./assets";
import { classLabels } from "./class-catalog";

export function ClassPicker({
  catalog,
  options = catalog,
  value,
  change,
  id,
  label,
  placeholder,
  disabled,
  filter = false,
}: {
  catalog: ModelClass[];
  options?: ModelClass[];
  value: string;
  change: (id: string) => void;
  id?: string;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  filter?: boolean;
}) {
  const display = classLabels(catalog);
  return (
    <Select
      value={filter && !value ? "*" : value}
      onValueChange={(id) => change(filter && id === "*" ? "" : id)}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        className="min-h-8 w-full max-w-full min-w-0 text-left whitespace-pre-wrap data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:[overflow-wrap:anywhere]"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" collisionPadding={8} className="max-w-(--radix-select-content-available-width)">
        {filter && <SelectItem value="*">全部模型分类</SelectItem>}
        {options.map((row) => (
          <SelectItem key={row.id} value={row.id} className="[overflow-wrap:anywhere] whitespace-pre-wrap">
            {filter && row.parentId ? `${row.type} / ${display(row)}` : display(row)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
