import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { noProject, projectName } from "./production";

export function ProjectFilter({
  current,
  rows,
  value,
  change,
  showLabel,
  retainValue,
}: {
  current?: string;
  rows: { project?: string }[];
  value: string;
  change: (project: string) => void;
  showLabel?: boolean;
  retainValue?: boolean;
}) {
  const names = new Set([...(current ? [current] : []), ...rows.map(projectName), noProject]);
  if (retainValue && value) names.add(value);
  return (
    <Filter
      label="项目部"
      showLabel={showLabel}
      options={Array.from(names, (name): [string, string] => [name, name])}
      value={value}
      change={change}
    />
  );
}

export function LocatedNumber({ kind, id, clear }: { kind: "申请" | "工单"; id: string; clear: () => void }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md bg-(--series-primary)/5 px-2 text-xs">
      <span role="status" className="min-w-0 [overflow-wrap:anywhere]">
        已定位{kind}　{id}
      </span>
      <Button variant="link" size="sm" className="px-1 text-(--series-primary)" onClick={clear}>
        取消定位
      </Button>
    </div>
  );
}

export function SearchField({
  value,
  change,
  placeholder = "搜索方案名称或任务内容",
}: {
  value: string;
  change: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="relative min-w-0 flex-1 basis-44">
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
      />
      <Input
        type="search"
        value={value}
        className="pl-8"
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => change(event.target.value)}
      />
    </div>
  );
}

export function Filter({
  label,
  value,
  change,
  options,
  disabled,
  quoteNames = false,
  showLabel = false,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  options: Record<string, string> | [string, string][];
  disabled?: boolean;
  quoteNames?: boolean;
  showLabel?: boolean;
}) {
  const all = `全部${label}`;
  const entries = Array.isArray(options) ? options : Object.entries(options);
  const counts = new Map<string, number>();
  if (quoteNames) {
    for (const [, name] of entries) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const items = entries.map(([key, name]) => ({
    key,
    name,
    title: quoteNames ? `「${name}」${counts.get(name) === 1 ? "" : ` · ${key}`}` : name,
  }));
  const selected = value ? items.find((item) => item.key === value)?.title : all;
  const shortAll = showLabel && !value && !items.some((item) => item.title === "全部");
  const field = (
    <Select
      disabled={disabled}
      value={value ? `=${value}` : "all"}
      onValueChange={(next) => change(next === "all" ? "" : next.slice(1))}
    >
      <SelectTrigger aria-label={label} title={selected} className="max-w-full min-w-0">
        <SelectValue>
          {quoteNames || shortAll ? (
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-pre">{shortAll ? "全部" : selected}</span>
          ) : undefined}
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(26rem,90vw)]">
        <SelectItem value="all" title={all}>
          {all}
        </SelectItem>
        {items.map(({ key, name, title }) => (
          <SelectItem
            key={key}
            value={`=${key}`}
            title={title}
            textValue={name}
            className={quoteNames ? "[overflow-wrap:anywhere] whitespace-pre-wrap" : "[overflow-wrap:anywhere]"}
          >
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (!showLabel) return field;
  return (
    <div className="grid max-w-full min-w-0 gap-1 text-sm">
      <span className="text-muted-foreground text-xs font-medium">{label}</span>
      {field}
    </div>
  );
}
