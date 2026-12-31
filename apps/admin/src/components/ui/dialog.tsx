"use client"

import * as React from "react"
import { cn } from "cn"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs motion-safe:data-open:animate-in data-open:fade-in-0 motion-safe:data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

// 嵌套窗关闭后，只有仍可用的原入口可以接回空闲的焦点。
function restoreDialogFocus(element: HTMLElement | null, event?: Event) {
  if (!element?.isConnected || event?.defaultPrevented) return
  const doc = element.ownerDocument
  if (
    doc.activeElement !== doc.body ||
    element.closest('[hidden], [inert], [aria-hidden=true], [aria-disabled=true], :disabled, [role=dialog][data-state=closed]')
  ) return
  event?.preventDefault()
  element.focus({ preventScroll: true })
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  const opener = React.useRef<{ dialog: EventTarget | null; element: HTMLElement | null } | null>(null)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-32px)] min-w-0 grid-cols-1 -translate-x-1/2 -translate-y-1/2 gap-[16px] rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm motion-safe:data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 motion-safe:data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          // 操作栏也可能在表单内。底部留白由它自身提供，避免吸底时露出下方内容。
          "[&:has([data-slot=dialog-footer])]:pb-0",
          // 让下拉框附带的原生 select 随表单滚动，避免其绝对定位撑高外窗。
          "[&>form.overflow-y-auto:has([data-slot=select-trigger])]:relative",
          showCloseButton && "[&>[data-slot=dialog-header]]:pe-[36px]",
          // 矮窗改由整窗滚动，避免固定头尾挤掉中间的表单。
          "[@media(max-height:30rem)]:[&:has(>[data-slot=dialog-header])]:grid-rows-none [@media(max-height:30rem)]:[&:has(>[data-slot=dialog-header])]:auto-rows-max [@media(max-height:30rem)]:[&:has(>[data-slot=dialog-header])]:overflow-y-auto",
          className
        )}
        onOpenAutoFocus={(event) => {
          const element = document.activeElement
          opener.current = {
            dialog: event.target,
            element: element instanceof HTMLElement && element !== document.body ? element : null,
          }
          onOpenAutoFocus?.(event)
        }}
        onCloseAutoFocus={onCloseAutoFocus ?? ((event) => {
          // 业务有专用回焦时由业务处理。旧窗延后退出时不能打断新窗口。
          if (opener.current?.dialog !== event.target || document.activeElement !== document.body) {
            event.preventDefault()
            return
          }
          restoreDialogFocus(opener.current.element, event)
        })}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-[12px] right-[12px] z-10 size-[32px]"
              size="icon-sm"
            >
              <XIcon />
              <span className="sr-only">关闭对话框</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex min-w-0 flex-col gap-1 border-b pb-3 wrap-anywhere [&:has(+[data-slot=dialog-footer])]:border-b-0 [&:has(+[data-slot=dialog-footer])]:pb-0", className)}
      {...props}
    />
  )
}

// 固定头尾的窗口由中间正文滚动，原生换焦可能只露出插入点或日期的某一段。
function revealField(target: Element, panel: HTMLElement, footer: HTMLElement, view: Window) {
  const input = target.localName === "input" &&
    ["text", "number", "date", "datetime-local", "time", "month"].includes(target.getAttribute("type") || "text")
  if ((!input && target.localName !== "textarea") || target.getAttribute("aria-hidden") === "true") return
  for (let body = target.parentElement; body && body !== panel; body = body.parentElement) {
    if (body.scrollHeight <= body.clientHeight || !["auto", "scroll"].includes(view.getComputedStyle(body).overflowY))
      continue
    const start = body.getBoundingClientRect().top + body.clientTop
    const bounds = panel.getBoundingClientRect()
    const top = Math.max(start, bounds.top)
    const bottom = Math.min(start + body.clientHeight, bounds.bottom, footer.getBoundingClientRect().top)
    const box = target.getBoundingClientRect()
    const room = bottom - top - box.height
    if (box.width <= 1 || box.height <= 1 || room < 0) return
    // 为焦点轮廓和偏移各留 2px，空间不足时优先显示整个输入框。
    const inset = Math.min(4, room / 2)
    if (box.top < top + inset) {
      // 仅在上沿受裁时，顺带露出紧邻且明确关联的上方标签。
      let first = box.top - inset
      const label = target.previousElementSibling
      if (target.id && label?.localName === "label" && label.getAttribute("for") === target.id) {
        const caption = label.getBoundingClientRect()
        if (caption.height > 1 && caption.bottom <= box.top && box.bottom + inset - caption.top <= bottom - top)
          first = Math.min(first, caption.top)
      }
      body.scrollTop -= top - first
    } else if (box.bottom > bottom - inset) body.scrollTop += box.bottom - bottom + inset
    return
  }
}

// 仅让能留出足够正文空间的操作栏吸底。按实际折行高度给键盘滚动预留位置。
function positionDialogFooter(footer: HTMLDivElement | null) {
  const panel = footer?.closest<HTMLElement>('[data-slot="dialog-content"]')
  if (!footer || !panel) return
  const gap = 8
  const update = () => {
    const height = footer.offsetHeight
    const pinned = height > 0 && height * 3 <= panel.clientHeight
    footer.toggleAttribute("data-pinned", pinned)
    panel.style.scrollPaddingBottom = pinned ? `${height + gap}px` : ""
  }
  // 等浏览器完成换焦和原生滚动，再检查正文及吸底栏的可见边界。
  const view = panel.ownerDocument.defaultView
  let frame: number | undefined
  const onTab = (event: KeyboardEvent) => {
    if (!view || event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
    if (frame !== undefined) view.cancelAnimationFrame(frame)
    frame = view.requestAnimationFrame(() => {
      frame = undefined
      const target = panel.ownerDocument.activeElement
      if (!target || target === event.target || footer.contains(target) ||
        target.closest('[data-slot="dialog-content"]') !== panel) return
      revealField(target, panel, footer, view)
      if (!footer.hasAttribute("data-pinned") || panel.scrollHeight <= panel.clientHeight) return
      const box = target.getBoundingClientRect()
      const bar = footer.getBoundingClientRect()
      if (box.bottom <= bar.top || box.top >= bar.bottom) return
      const room = box.top - panel.getBoundingClientRect().top - gap
      const delta = Math.min(box.bottom - bar.top + gap, room)
      if (delta > 0) panel.scrollTop += Math.ceil(delta)
    })
  }
  const observer = new ResizeObserver(update)
  observer.observe(panel)
  observer.observe(footer)
  panel.addEventListener("keydown", onTab)
  return () => {
    panel.removeEventListener("keydown", onTab)
    if (frame !== undefined) view?.cancelAnimationFrame(frame)
    observer.disconnect()
    panel.style.scrollPaddingBottom = ""
  }
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      ref={positionDialogFooter}
      className={cn(
        "-mx-4 flex min-w-0 shrink-0 flex-wrap justify-end gap-2 border-t bg-card px-4 py-[12px] data-pinned:sticky data-pinned:bottom-0 data-pinned:z-20",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button type="button" variant="outline">关闭</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading min-w-0 text-[max(18px,1.05rem)] leading-snug font-semibold wrap-anywhere",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "min-w-0 text-[max(14px,0.75rem)] leading-normal wrap-anywhere text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  positionDialogFooter,
  restoreDialogFocus,
}
