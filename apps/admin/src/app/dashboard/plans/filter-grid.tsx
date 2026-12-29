import type { ReactNode } from "react";

// 让筛选字段按实际面板宽度换行，给同排的搜索和重置保留空间。
export function FilterGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-w-0 flex-[1_1_40rem] grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] items-end gap-x-4 gap-y-3 [&_[data-slot=select-trigger]]:h-9 [&_[data-slot=select-trigger]]:w-full [&_[data-slot=select-trigger]]:min-w-0 [&_input]:h-9 [&_input]:min-w-0 [&_select]:h-9 [&_select]:min-w-0 [&>button]:h-9 [&>button]:w-fit [&>div]:min-w-0 [&~button]:h-9 [&~button]:self-end [&~button>.lucide-rotate-ccw]:hidden [&~button>.lucide-search]:hidden">
      {children}
    </div>
  );
}
