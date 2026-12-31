import { type ReactElement, type ReactNode, useRef, useState } from "react";

import { DropdownMenu } from "radix-ui";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { restoreButtonFocus } from "../_components/return-focus";

// 弹窗内的部门、档案和菜单名称可带编号，选中后仍需完整可读。
export const directorySelectClass =
  "min-h-8 w-full min-w-0 py-1 text-left whitespace-normal data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:wrap-anywhere";

// 长确认窗、只读窗从题名开始阅读，避免初始焦点直接落到底部操作。
export function focusDirectoryTitle(event: Event) {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const title = event.currentTarget.querySelector<HTMLElement>('[data-slot="dialog-title"]');
  if (!title) return;
  event.preventDefault();
  title.focus({ preventScroll: true });
}

export function DirectoryHint({
  text,
  children,
  endInset = 0,
}: {
  text: string;
  children: ReactElement;
  endInset?: number;
}) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={4}
        align={endInset ? "end" : "center"}
        alignOffset={endInset}
        collisionPadding={8}
        className="pointer-events-none max-w-[min(20rem,var(--radix-tooltip-content-available-width))] data-closed:hidden"
      >
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

export function DirectoryAction({
  name,
  label,
  disabled,
  select,
}: {
  name: string;
  label: string;
  disabled?: boolean;
  select: () => void;
}) {
  return (
    <DropdownMenu.Item
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      className="focus:bg-accent focus:text-accent-foreground cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-disabled:pointer-events-none data-disabled:opacity-50"
      disabled={disabled}
      onSelect={select}
    >
      {name}
    </DropdownMenu.Item>
  );
}

export function DirectoryMore({
  label,
  hint,
  children,
  details = [],
}: {
  label: string;
  hint?: string;
  children?: ReactNode;
  details?: { name: string; label: string; content: ReactNode }[];
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState("");
  const detail = details.find((item) => item.name === active);
  const button = (
    <DropdownMenu.Trigger asChild>
      <Button type="button" ref={trigger} size="sm" variant="ghost" aria-label={`更多操作 · ${label}`}>
        更多
      </Button>
    </DropdownMenu.Trigger>
  );
  return (
    <>
      <DropdownMenu.Root modal={false}>
        {hint ? (
          <DirectoryHint text={hint} endInset={36}>
            {button}
          </DirectoryHint>
        ) : (
          button
        )}
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            collisionPadding={8}
            aria-label={`更多操作 · ${label}`}
            className="bg-popover text-popover-foreground z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-36 overflow-y-auto rounded-lg border p-1 shadow-md"
            onCloseAutoFocus={(event) => {
              // 子窗口接手焦点，不能再把焦点拉回菜单按钮。
              if (trigger.current?.closest("[inert], [aria-hidden=true]")) event.preventDefault();
            }}
          >
            {details.map(({ name, label }) => (
              <DirectoryAction key={name} name={name} label={label} select={() => setActive(name)} />
            ))}
            {children}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {detail && (
        <Dialog open onOpenChange={(open) => !open && setActive("")}>
          <DialogContent
            aria-describedby={undefined}
            className="max-h-[85dvh] grid-cols-1 overflow-y-auto text-sm wrap-anywhere sm:max-w-lg"
            onOpenAutoFocus={focusDirectoryTitle}
            onCloseAutoFocus={(event) => restoreButtonFocus(trigger.current, event)}
          >
            <DialogHeader>
              <DialogTitle tabIndex={-1}>{detail.label}</DialogTitle>
            </DialogHeader>
            <div className="space-y-2">{detail.content}</div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
