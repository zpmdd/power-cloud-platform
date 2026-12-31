import { useRef } from "react";

import { DropdownMenu } from "radix-ui";

import { Button } from "@/components/ui/button";

export type RowAction = {
  label: string;
  name?: string;
  disabled?: boolean;
  hint?: string;
  select: (trigger: HTMLButtonElement) => void;
};

// 菜单项关闭后会卸载，弹窗应回到本行仍在的“更多”按钮。
export function RowMore({ row, actions }: { row: string; actions: RowAction[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  if (!actions.length) return null;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          ref={trigger}
          className="text-primary px-2"
          aria-label={`更多操作 · ${row}`}
          aria-description={actions.map(({ label }) => label).join("、")}
        >
          更多
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          aria-label={`更多操作 · ${row}`}
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="bg-popover text-popover-foreground z-50 max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(20rem,90vw)] min-w-32 overflow-y-auto rounded-md border p-1 shadow-md"
          onCloseAutoFocus={(event) => {
            if (trigger.current?.ownerDocument.activeElement?.closest('[role="dialog"]')) event.preventDefault();
          }}
        >
          {actions.map(({ label, name, hint, disabled, select }) => (
            <DropdownMenu.Item
              key={label}
              aria-label={name ?? `${label} · ${row}`}
              aria-description={hint}
              disabled={disabled}
              textValue={label}
              className="data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:text-muted-foreground cursor-pointer rounded-sm px-3 py-2 text-sm wrap-anywhere outline-none data-disabled:cursor-not-allowed"
              onSelect={() => {
                const button = trigger.current;
                if (!button) return;
                button.focus({ preventScroll: true });
                select(button);
              }}
            >
              {label}
              {hint && <span className="text-muted-foreground mt-1 block text-xs">{hint}</span>}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
