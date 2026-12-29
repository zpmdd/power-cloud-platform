type Props = { counts: number[]; selected: number; select: (month: number) => void };

// 每根柱保留月筛选按钮，读数始终可见，全年共用同一刻度。
export function RecordMonths({ counts, selected, select }: Props) {
  const peak = Math.max(1, ...counts);
  return (
    <fieldset
      className="grid min-w-0 grid-cols-6 gap-1 px-3 pt-3 text-[length:var(--work-label)] tabular-nums @min-[640px]:grid-cols-12"
      aria-label="按月筛选记录"
    >
      {counts.map((count, i) => {
        const month = i + 1;
        const label = `${month} 月，${count} 条`;
        return (
          <button
            key={month}
            type="button"
            aria-pressed={selected === month}
            aria-label={label}
            title={label}
            onClick={() => select(selected === month ? 0 : month)}
            className="group hover:bg-muted focus-visible:outline-ring aria-pressed:text-primary grid min-w-0 gap-1 rounded-md py-1 font-medium text-(--axis-ink) focus-visible:outline-2 aria-pressed:bg-(--row-selected) aria-pressed:ring-1 aria-pressed:ring-current motion-safe:transition-colors"
          >
            <span className="group-hover:text-primary wrap-anywhere">{count}</span>
            <span className="relative flex h-[64px] items-end justify-center border-b before:absolute before:inset-x-0 before:top-1/2 before:border-t before:border-dashed">
              <span
                className="relative w-3/5 max-w-[36px] rounded-t-sm bg-(--series-primary) group-hover:bg-(--series-secondary) group-focus-visible:bg-(--series-secondary) group-aria-pressed:bg-(--series-secondary) motion-safe:transition-[height,background-color] motion-safe:duration-200"
                style={{ height: `${(count / peak) * 100}%` }}
              />
            </span>
            <span>{month} 月</span>
          </button>
        );
      })}
    </fieldset>
  );
}
