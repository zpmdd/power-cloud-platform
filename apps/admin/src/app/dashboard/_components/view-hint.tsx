import { type PointerEvent, type ReactElement, useRef, useState } from "react";

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

type Bounds = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export function inViewHint(x: number, y: number, button: Bounds, hint: Bounds) {
  const inside = (box: Bounds) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  if (inside(button) || inside(hint)) return true;
  // 浮签可能翻到按钮下方，保留两者之间可移入文字的通道。
  const [upper, lower] = button.top < hint.top ? [button, hint] : [hint, button];
  return (
    y >= upper.bottom &&
    y <= lower.top &&
    x >= Math.min(button.left, hint.left) &&
    x <= Math.max(button.right, hint.right)
  );
}

export function ViewHint({
  children,
  sideOffset,
  text = "查看",
}: {
  children: ReactElement;
  sideOffset?: number;
  text?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);

  function leave(event: PointerEvent<HTMLElement>) {
    const button = trigger.current;
    const hint = content.current;
    if (!open || !button || !hint || button.matches(":focus-within") || hint.matches(":focus-within")) return;
    if (!inViewHint(event.clientX, event.clientY, button.getBoundingClientRect(), hint.getBoundingClientRect())) {
      setOpen(false);
    }
  }

  // 每个按钮独立响应首次移入，不受相邻按钮的悬停保护影响。
  return (
    <TooltipProvider>
      <Tooltip open={open} onOpenChange={setOpen}>
        <TooltipTrigger asChild ref={trigger} onPointerLeave={leave}>
          {children}
        </TooltipTrigger>
        <TooltipContent ref={content} side="top" sideOffset={sideOffset} onPointerLeave={leave}>
          {text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
