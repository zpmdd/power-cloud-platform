"use client";

import { type ReactNode, useSyncExternalStore } from "react";

import { CircleQuestionMark, Ellipsis, Maximize, MessageSquareMore, Minimize, Search } from "lucide-react";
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
          <p>
            按 <kbd>⌘ K</kbd> 或 <kbd>Ctrl K</kbd> 搜索功能。用上下方向键选择，回车打开。
          </p>
          <p>点击左上角的电力云平台返回首页。在工作台标签上，用左右方向键移动焦点，按回车打开所选页面。</p>
          <p>站点名称旁可切换电站。存在未处理的编辑时，请先按工作台提醒完成当前操作。</p>
          <p>
            从字体与布局设置调整字号和主题。进入全屏后按 <kbd>Esc</kbd> 退出。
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
            className="relative"
            title="工作台提醒"
            aria-label={`工作台提醒，${messages.length} 条`}
          >
            <MessageSquareMore />
            {messages.length > 0 && (
              <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500" />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          aria-label="工作台提醒"
          className="max-w-[calc(100vw-1rem)] gap-2 p-4"
        >
          <PopoverTitle>工作台提醒</PopoverTitle>
          {messages.length ? (
            <ul className="space-y-2 break-words">
              {messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">当前没有待处理的工作台提醒。</p>
          )}
          <p className="text-muted-foreground border-t pt-2 text-xs">仅显示本页的编辑、站点、菜单与偏好设置提醒。</p>
        </PopoverContent>
      </Popover>
      <div className="workbench-secondary">{tools}</div>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="icon"
            className="workbench-more"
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
          className="w-auto max-w-[calc(100vw-1rem)] flex-row flex-wrap gap-1 p-1.5"
        >
          {tools}
        </PopoverContent>
      </Popover>
    </>
  );
}
