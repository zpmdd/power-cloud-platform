import { ChevronDown, ChevronRight, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { Named } from "./organization";

type FilterProps = { value: string; change: (value: string) => void };

export function SearchBox({
  value,
  change,
  label,
  placeholder = label,
}: FilterProps & { label: string; placeholder?: string }) {
  return (
    <div className="relative w-full @sm:w-56">
      <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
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
  options = [
    { id: "enabled", name: "启用" },
    { id: "disabled", name: "停用" },
  ],
  quoteNames = false,
}: FilterProps & { label?: string; options?: Named[]; quoteNames?: boolean }) {
  const choices = options.map(({ id, name }) => ({ id, name, text: quoteNames ? `「${name}」` : name }));
  const selected = value === "all" ? label : (choices.find((item) => item.id === value)?.text ?? value);
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger
        aria-label={quoteNames && value !== "all" ? `${label}，已选${selected}` : label}
        title={selected}
        className="max-w-[min(24rem,80vw)] *:data-[slot=select-value]:min-w-0"
      >
        <SelectValue>
          <span className="truncate whitespace-pre">{selected}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
        <SelectItem value="all" title={label}>
          {label}
        </SelectItem>
        {choices.map(({ id, name, text }) => (
          <SelectItem key={id} value={id} textValue={name} title={text} className="wrap-anywhere whitespace-pre-wrap">
            {text}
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
