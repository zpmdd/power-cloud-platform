import type { ReactNode } from "react";

import { cn } from "cn";

const layouts = {
  pair: "",
  three: "@min-[560px]:grid-cols-[1.3fr_1fr_1.25fr]",
  four: "@min-[600px]:grid-cols-[1.25fr_1.15fr_0.8fr_1fr]",
  inspections: "@min-[710px]:grid-cols-[1.15fr_0.95fr_1.1fr_1.2fr_1fr]",
  production:
    "@min-[350px]:grid-cols-[1fr_minmax(224px,1.6fr)] @min-[510px]:grid-cols-[1fr_minmax(224px,1.6fr)_1fr] @min-[640px]:grid-cols-[1fr_minmax(224px,1.6fr)_1.1fr_1fr_1.05fr]",
};

// 字段和按钮同排，按字段实际可用宽度换行。下拉框的隐藏表单控件不占用行距。
export function FilterRow({ layout, children }: { layout: keyof typeof layouts; children: ReactNode }) {
  return (
    <div
      className={cn(
        "[&~button[type=submit]]:border-primary/30 [&~button[type=submit]]:bg-primary/5 [&~button[type=submit]]:text-primary [&~button[type=submit]:hover]:bg-primary/10 @container min-w-0 [&~button]:h-[36px] [&~button]:self-end [&~button>.lucide-rotate-ccw]:hidden [&~button>.lucide-search]:hidden",
        layout === "pair" ? "flex-[1_1_360px]" : "flex-[1_1_620px]",
        layout === "production" && "@max-[980px]:basis-full",
      )}
    >
      <div
        className={cn(
          "grid grid-cols-1 items-end gap-[12px] @min-[350px]:grid-cols-2 [&_[data-slot=select-trigger]]:h-[36px] [&_[data-slot=select-trigger]]:w-full [&_input]:h-[36px] [&_select]:h-[36px] [&_select]:w-full [&_select]:min-w-0 [&>div]:min-w-0",
          layout !== "pair" && "@min-[510px]:grid-cols-3",
          layouts[layout],
        )}
      >
        {children}
      </div>
    </div>
  );
}

// 让筛选字段按实际面板宽度换行，给同排的搜索和重置保留空间。
export function FilterGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-w-0 flex-[1_1_40rem] grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] items-end gap-x-4 gap-y-3 [&_[data-slot=select-trigger]]:h-9 [&_[data-slot=select-trigger]]:w-full [&_[data-slot=select-trigger]]:min-w-0 [&_input]:h-9 [&_input]:min-w-0 [&_select]:h-9 [&_select]:min-w-0 [&>button]:h-9 [&>button]:w-fit [&>div]:min-w-0 [&~button]:h-9 [&~button]:self-end [&~button>.lucide-rotate-ccw]:hidden [&~button>.lucide-search]:hidden">
      {children}
    </div>
  );
}
