import { useEffect, useRef } from "react";

import { DropdownMenu } from "radix-ui";

import { Button } from "@/components/ui/button";

import { restoreButtonFocus } from "../_components/return-focus";
import { ViewHint } from "../_components/view-hint";

export function MeteringViewButton({
  label,
  viewing,
  onClick,
}: {
  label: string;
  viewing: boolean;
  onClick: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!viewing) return;
    const trigger = button.current;
    return () => restoreButtonFocus(trigger);
  }, [viewing]);

  return (
    <ViewHint sideOffset={4}>
      <Button ref={button} size="sm" variant="ghost" aria-label={`查看 ${label}`} onClick={onClick}>
        查看
      </Button>
    </ViewHint>
  );
}

export function RowMore({
  label,
  action,
  disabledReason,
  open,
}: {
  label: string;
  action: string;
  disabledReason?: string;
  open: (trigger: HTMLButtonElement) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = useRef<boolean>(false);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" ref={trigger} size="sm" variant="ghost" aria-label={`更多操作 · ${label}`}>
          更多
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="bg-popover text-popover-foreground z-50 max-w-[min(18rem,90vw)] rounded-md border p-1 text-sm shadow-md"
          onCloseAutoFocus={(event) => {
            // 等菜单退出再打开对话框，返回时仍能找到本行触发按钮。
            if (!chosen.current || !trigger.current) return;
            chosen.current = false;
            event.preventDefault();
            trigger.current.focus({ preventScroll: true });
            open(trigger.current);
          }}
        >
          <DropdownMenu.Item
            disabled={!!disabledReason}
            aria-label={`${action} · ${label}${disabledReason ? `，${disabledReason}` : ""}`}
            className="data-highlighted:bg-accent data-highlighted:text-accent-foreground cursor-pointer rounded-sm px-3 py-1.5 outline-none data-disabled:cursor-default data-disabled:opacity-60"
            onSelect={() => {
              chosen.current = true;
            }}
          >
            {action}
          </DropdownMenu.Item>
          {disabledReason && <p className="text-muted-foreground px-3 py-1.5 text-xs">{disabledReason}</p>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
