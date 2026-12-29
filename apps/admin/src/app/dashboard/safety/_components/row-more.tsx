import { type ComponentProps, createContext, type ReactNode, type RefObject, useContext, useRef } from "react";

import { DropdownMenu } from "radix-ui";

import { Button } from "@/components/ui/button";

const Trigger = createContext<RefObject<HTMLButtonElement | null> | null>(null);

export function RowMore({ label, children }: { label: string; children: ReactNode }) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu.Root modal={false}>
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
          aria-label={`更多操作 · ${label}`}
          className="bg-popover text-popover-foreground z-50 grid max-h-(--radix-dropdown-menu-content-available-height) max-w-[min(18rem,92vw)] min-w-32 gap-1 overflow-y-auto rounded-lg border p-1 shadow-md"
          onCloseAutoFocus={(event) => {
            if (trigger.current?.closest("[inert], [aria-hidden=true]")) event.preventDefault();
          }}
        >
          <Trigger.Provider value={trigger}>{children}</Trigger.Provider>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// 同一动作可放在工具栏或行菜单。打开弹窗时保留常驻入口，避免关闭后回焦到已卸载的菜单项。
export function RowCommand({
  choose,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick"> & { choose?: (trigger: HTMLButtonElement) => void }) {
  const trigger = useContext(Trigger);
  if (!trigger) return <Button {...props} onClick={(event) => choose?.(event.currentTarget)} />;
  return (
    <DropdownMenu.Item
      asChild
      disabled={props.disabled}
      onSelect={() => {
        if (trigger.current) choose?.(trigger.current);
      }}
      className="data-highlighted:bg-accent data-highlighted:text-accent-foreground h-auto min-h-9 w-full justify-start text-left whitespace-normal"
    >
      <Button {...props} />
    </DropdownMenu.Item>
  );
}
