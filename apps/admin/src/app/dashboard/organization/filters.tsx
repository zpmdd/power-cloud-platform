import { ChevronDown, ChevronRight, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { Named } from "./organization";

type FilterProps = { value: string; change: (value: string) => void };

export function SearchBox({ value, change, label }: FilterProps & { label: string }) {
  return (
    <div className="relative w-full @sm:w-56">
      <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        className="h-8 pl-8 text-sm"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  );
}

export function Filter({
  value,
  change,
  label = "全部状态",
  options,
}: FilterProps & { label?: string; options?: Named[] }) {
  const choices = options ?? [
    { id: "enabled", name: "启用" },
    { id: "disabled", name: "停用" },
  ];
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value="all">{label}</SelectItem>
        {choices.map((item) => (
          <SelectItem key={item.id} value={item.id}>
            {item.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function State({ enabled }: { enabled: boolean }) {
  return (
    <span
      className={
        enabled
          ? "inline-flex items-center gap-1.5 text-(--series-secondary)"
          : "text-muted-foreground inline-flex items-center gap-1.5"
      }
    >
      <span className="size-1.5 rounded-full bg-current" />
      {enabled ? "启用" : "停用"}
    </span>
  );
}

export function Branch({ name, open, toggle }: { name: string; open: boolean; toggle: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-expanded={open}
      aria-label={(open ? "收起" : "展开") + name}
      onClick={toggle}
    >
      {open ? <ChevronDown /> : <ChevronRight />}
    </Button>
  );
}
