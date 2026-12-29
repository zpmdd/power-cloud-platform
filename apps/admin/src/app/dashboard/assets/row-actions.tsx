import { createContext, type ReactNode, useContext, useRef } from "react";

import { DropdownMenu } from "radix-ui";

import { Button } from "@/components/ui/button";

type Choose = (trigger: HTMLButtonElement) => void;
const Selection = createContext<((choose: Choose) => void) | null>(null);

export function RowMore({ label, children }: { label: string; children: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<Choose | null>(null);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button ref={trigger} type="button" size="sm" variant="ghost" aria-label={`更多操作 · ${label}`}>
          更多
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="bg-popover text-popover-foreground z-50 max-h-(--radix-dropdown-menu-content-available-height) w-max max-w-[min(18rem,90vw)] min-w-32 overflow-y-auto rounded-md border p-1 text-(length:--work-body) shadow-md"
          onCloseAutoFocus={(event) => {
            // 菜单项退出后再开原窗口，关闭窗口时仍能回到本行。
            const choose = pending.current;
            pending.current = null;
            if (!choose || !trigger.current) return;
            event.preventDefault();
            trigger.current.focus({ preventScroll: true });
            choose(trigger.current);
          }}
        >
          <Selection.Provider
            value={(choose) => {
              pending.current = choose;
            }}
          >
            {children}
          </Selection.Provider>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function RowAction({
  label,
  title,
  disabled,
  choose,
  children,
  dialog,
}: {
  label: string;
  title?: string;
  disabled?: boolean;
  choose: Choose;
  children: string;
  dialog?: boolean;
}) {
  const select = useContext(Selection);
  const props = { "aria-label": label, "aria-haspopup": dialog ? ("dialog" as const) : undefined, title, disabled };
  if (!select) {
    return (
      <Button {...props} type="button" size="sm" variant="ghost" onClick={(event) => choose(event.currentTarget)}>
        {children}
      </Button>
    );
  }
  return (
    <DropdownMenu.Item
      {...props}
      textValue={children}
      className="data-highlighted:bg-accent data-highlighted:text-accent-foreground cursor-pointer rounded-sm px-3 py-2 wrap-anywhere outline-none data-disabled:cursor-default data-disabled:opacity-60"
      onSelect={() => select(choose)}
    >
      {children}
      {disabled && title && <span className="text-muted-foreground block text-(length:--work-note)">{title}</span>}
    </DropdownMenu.Item>
  );
}
