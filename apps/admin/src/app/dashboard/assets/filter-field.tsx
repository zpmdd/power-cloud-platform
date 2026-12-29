import type { ReactNode } from "react";

export const filterGrid =
  "grid min-w-0 grid-cols-1 items-center gap-3 @[488px]:grid-cols-2 @[748px]:grid-cols-3 @[1020px]:grid-cols-4";

export function FilterField({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[max(68px,4em)_minmax(0,1fr)] items-center gap-2 text-(length:--work-body) [&_[data-slot=select-trigger]]:h-auto [&_[data-slot=select-trigger]]:min-h-[36px] [&_[data-slot=select-trigger]]:w-full [&_[data-slot=select-trigger]]:max-w-full [&_[data-slot=select-trigger]]:min-w-0 [&_[data-slot=select-trigger]]:text-left [&_[data-slot=select-trigger]]:text-(length:--work-body) [&_[data-slot=select-value]]:min-w-0 [&_input]:text-(length:--work-body) [&_input]:placeholder:text-(length:--work-note) [&>[data-slot=input]]:h-[36px]">
      <div className="text-muted-foreground text-right font-medium">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}
      </div>
      {children}
    </div>
  );
}
