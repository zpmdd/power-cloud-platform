import { type ReactNode, useState } from "react";

import { Grid2X2, Pencil } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useVisibleSelection } from "../training/shared";
import { RowInfo } from "./list-tools";
import { type Named, toggle } from "./organization";

export function DirectoryField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-directory-field="">
      <span>{label}</span>
      {children}
    </div>
  );
}

export function useDirectoryColumns(label: string, columns: string[], identifiers = [columns[0]]) {
  const [hidden, setHidden] = useState<string[]>([]);
  const shown = (name: string) => !hidden.includes(name);
  const remaining = identifiers.filter(shown);
  const picker = (
    <RowInfo label={`${label}表显示列`} icon={<Grid2X2 />}>
      {columns.map((name) => (
        <label key={name} className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={shown(name)}
            disabled={remaining.length === 1 && remaining[0] === name}
            onChange={() => setHidden(toggle(hidden, name))}
          />
          {name}
        </label>
      ))}
      <p className="text-muted-foreground text-xs">
        {identifiers.length === 1 ? `${identifiers[0]}始终显示。` : `${identifiers.join("和")}至少保留一列。`}
      </p>
      <Button size="sm" variant="outline" disabled={!hidden.length} onClick={() => setHidden([])}>
        恢复默认列
      </Button>
    </RowInfo>
  );
  return { shown, picker };
}

export function useDirectorySelection<T extends Named>(rows: T[], edit: (item: T) => void, disabled: boolean) {
  const { single, header, checkbox } = useVisibleSelection(rows);
  const label = single ? `修改虚构档案 · ${single.name}（${single.id}）` : "请在本页勾选一条虚构档案";
  return {
    single,
    header: (
      <th className="w-10" title="全选或取消选择本页">
        {header}
      </th>
    ),
    cell: (item: T) => <td>{checkbox(item, `${item.name}（${item.id}）`)}</td>,
    modify: (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled || !single}
        title={label}
        aria-label={label}
        onClick={() => single && edit(single)}
      >
        <Pencil /> 修改
      </Button>
    ),
  };
}
