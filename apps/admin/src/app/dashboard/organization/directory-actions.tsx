import {
  createContext,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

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

// 同窗换步不触发打开事件。先读核对内容，返回时再将焦点交回原表单。
export function useReviewTitle(review: boolean) {
  const title = useRef<HTMLHeadingElement>(null);
  const previous = useRef(review);
  useLayoutEffect(() => {
    if (previous.current === review) return;
    previous.current = review;
    if (title.current) focusDirectoryStep(title.current, review);
  }, [review]);
  return title;
}

export function focusDirectoryStep(heading: HTMLHeadingElement, review: boolean) {
  const panel = heading.closest<HTMLElement>('[data-slot="dialog-content"]');
  if (!panel || panel.closest('[inert], [aria-hidden="true"]')) return;
  panel.scrollTop = 0;
  const field = !review && panel.querySelector<HTMLElement>("[data-edit-start]:enabled");
  if (field) field.focus();
  else heading.focus({ preventScroll: true });
}

// 放弃草稿后，原按钮可能已移除或禁用。等视图更新，再尝试接回同一区域的空闲焦点。
export function useDraftFocus<T extends HTMLElement = HTMLDivElement>(selector: string) {
  const region = useRef<T>(null);
  function restore() {
    requestAnimationFrame(() => {
      const target = region.current?.querySelector<HTMLElement>(selector);
      if (!target || target.ownerDocument.activeElement !== target.ownerDocument.body) return;
      restoreButtonFocus(target);
      if (target.ownerDocument.activeElement === target) target.scrollIntoView({ block: "nearest" });
    });
  }
  return { region, restore };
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

// 菜单项随选择卸载，跨组件打开的窗口要记住这一行仍在的“更多”按钮。
const MoreButton = createContext<RefObject<HTMLButtonElement | null> | null>(null);

export function DirectoryAction({
  name,
  label,
  disabled,
  select,
}: {
  name: string;
  label: string;
  disabled?: boolean;
  select: (trigger: HTMLButtonElement | null) => void;
}) {
  const trigger = useContext(MoreButton);
  return (
    <DropdownMenu.Item
      aria-label={label}
      title={label}
      aria-haspopup="dialog"
      className="focus:bg-accent focus:text-accent-foreground cursor-pointer rounded-md px-3 py-2 text-sm outline-none data-disabled:pointer-events-none data-disabled:opacity-50"
      disabled={disabled}
      onSelect={() => select(trigger?.current ?? null)}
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
            <MoreButton value={trigger}>{children}</MoreButton>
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
