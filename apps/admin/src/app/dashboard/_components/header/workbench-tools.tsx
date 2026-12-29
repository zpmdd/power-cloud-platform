"use client";

import { type ReactNode, useSyncExternalStore } from "react";

import { Bell, CircleQuestionMark, Ellipsis, Maximize, Minimize, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useSidebar } from "@/components/ui/sidebar";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { useScope } from "../scope";
import { useMenuApplication } from "../workspace/menu-application";
import { useWorkspace } from "../workspace/workspace";

function watchScreen(update: () => void) {
  document.addEventListener("fullscreenchange", update);
  return () => document.removeEventListener("fullscreenchange", update);
}

export function WorkbenchFullscreen() {
  const active = useSyncExternalStore(
    watchScreen,
    () => document.fullscreenElement === document.documentElement,
    () => false,
  );
  const title = active ? "退出工作台全屏" : "工作台全屏";

  async function toggle() {
    try {
      if (active) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await document.documentElement.requestFullscreen();
      else toast.info("当前浏览器未启用全屏功能");
    } catch {
      toast.info("暂时无法切换全屏，请使用浏览器的全屏菜单");
    }
  }

  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      onClick={toggle}
      title={title}
      aria-label={title}
      aria-pressed={active}
    >
      {active ? <Minimize /> : <Maximize />}
    </Button>
  );
}

export function WorkbenchTools({ children }: { children: ReactNode }) {
  const { isMobile, open } = useSidebar();
  const offscreen = usePreferencesStore((state) => state.values.sidebar_collapsible === "offcanvas");
  const { setSearchOpen } = useWorkspace();
  const { changeNotice, error } = useScope();
  const menu = useMenuApplication();
  const failed = usePreferencesStore((state) => state.failed);
  const notices = [changeNotice, error, menu?.status?.error, failed && "偏好设置未保存，请在字体与布局设置中重试。"];
  const messages = [...new Set(notices.filter((text): text is string => Boolean(text)))];

  const tools = (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" size="icon" variant="ghost" title="操作帮助" aria-label="操作帮助">
            <CircleQuestionMark />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          aria-label="操作帮助"
          className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] gap-2 overflow-y-auto p-4 leading-relaxed"
        >
          <PopoverTitle>操作帮助</PopoverTitle>
          <dl className="[&_kbd]:bg-muted grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 border-y py-3 text-[length:var(--work-body)] [&_dd]:text-right [&_kbd]:rounded [&_kbd]:px-1.5 [&_kbd]:py-0.5">
            <dt>搜索功能</dt>
            <dd>
              <kbd>Ctrl K</kbd> / <kbd>⌘ K</kbd>
            </dd>
            <dt>选择搜索结果</dt>
            <dd>
              <kbd>↑</kbd> <kbd>↓</kbd>
            </dd>
            <dt>切换标签焦点</dt>
            <dd>
              <kbd>←</kbd> <kbd>→</kbd>
            </dd>
            <dt>打开选中项</dt>
            <dd>
              <kbd>Enter</kbd>
            </dd>
            <dt>退出全屏</dt>
            <dd>
              <kbd>Esc</kbd>
            </dd>
          </dl>
          <p className="text-muted-foreground text-[length:var(--work-label)]">
            左上角平台名称返回首页。切站前请先处理工作台提醒中的未保存内容。
          </p>
        </PopoverContent>
      </Popover>
      <WorkbenchFullscreen />
      {children}
    </>
  );
  return (
    <>
      {!isMobile && !open && offscreen && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          title="搜索功能与最近访问"
          aria-label="搜索功能"
          onClick={() => setSearchOpen(true)}
        >
          <Search />
        </Button>
      )}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="aria-expanded:bg-muted relative"
            title="工作台提醒"
            aria-label={`工作台提醒，${messages.length} 条`}
          >
            <Bell />
            {messages.length > 0 && (
              <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          aria-label="工作台提醒"
          className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1rem)] gap-3 overflow-y-auto overscroll-contain p-4"
        >
          <PopoverTitle>工作台提醒</PopoverTitle>
          {messages.length ? (
            <ul className="divide-y wrap-anywhere text-[length:var(--work-body)] [&_li]:py-2">
              {messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">暂无待处理提醒</p>
          )}
        </PopoverContent>
      </Popover>
      <div className="workbench-secondary">{tools}</div>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="icon"
            className="workbench-more aria-expanded:bg-muted"
            variant="ghost"
            title="更多工具"
            aria-label="更多工具"
          >
            <Ellipsis />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          aria-label="工作台工具"
          className="w-auto max-w-[calc(100vw-1rem)] flex-row flex-wrap items-center gap-1 p-1.5"
        >
          {tools}
        </PopoverContent>
      </Popover>
    </>
  );
}
