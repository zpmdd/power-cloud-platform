import { useState } from "react";

// 只从当前可选集合取回勾选项。刷新或回执替换对象后，旧勾选不能带到新版本上。
export function useWorkSelection<T>(eligible: T[], visible: T[], limit = Number.POSITIVE_INFINITY) {
  const [checked, setChecked] = useState<T[]>([]);
  const allowed = new Set(eligible);
  const page = visible.filter((row) => allowed.has(row));
  const previous = new Set(checked);
  const selected = eligible.filter((row) => previous.has(row));
  const marked = new Set(selected);
  const full = page.length > 0 && page.every((row) => marked.has(row));

  function toggle(rows: T[], on: boolean) {
    const next = new Set(selected);
    for (const row of rows) {
      if (on) next.add(row);
      else next.delete(row);
    }
    if (next.size <= limit) setChecked([...next]);
  }

  function header(label: string) {
    return (
      <input
        aria-label={label}
        type="checkbox"
        checked={full}
        ref={(node) => {
          if (node) node.indeterminate = !full && page.some((row) => marked.has(row));
        }}
        disabled={!page.length || new Set([...selected, ...page]).size > limit}
        onChange={(event) => toggle(page, event.target.checked)}
      />
    );
  }

  function checkbox(row: T, label: string) {
    return (
      <input
        aria-label={label}
        type="checkbox"
        checked={marked.has(row)}
        disabled={!allowed.has(row) || (!marked.has(row) && selected.length >= limit)}
        onChange={(event) => toggle([row], event.target.checked)}
      />
    );
  }

  return { selected, marked, setChecked, header, checkbox };
}
