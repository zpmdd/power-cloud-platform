import { Fragment } from "react";

import { Button } from "@/components/ui/button";

type Props = {
  current: number;
  pages: number;
  onChange: (page: number) => void;
};

export function PageNumbers({ current, pages, onChange }: Props) {
  const start = Math.max(2, Math.min(current - 2, pages - 5));
  const end = Math.min(start + 4, pages - 1);
  const numbers = [1];
  for (let page = start; page <= end; page++) numbers.push(page);
  if (pages > 1) numbers.push(pages);

  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1">
      <span className="sr-only" aria-live="polite">
        第 {current} / {pages} 页
      </span>
      {numbers.map((page, index) => (
        <Fragment key={page}>
          {index > 0 && page > numbers[index - 1] + 1 && (
            <span className="px-1" aria-hidden>
              …
            </span>
          )}
          <Button
            type="button"
            variant={current === page ? "default" : "secondary"}
            size="sm"
            className="min-w-7 px-1.5 text-xs tabular-nums"
            aria-current={current === page ? "page" : undefined}
            aria-label={`第 ${page} 页`}
            onClick={() => onChange(page)}
          >
            {page}
          </Button>
        </Fragment>
      ))}
    </span>
  );
}
