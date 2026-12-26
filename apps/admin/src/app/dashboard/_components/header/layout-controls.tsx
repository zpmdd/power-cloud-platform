"use client";

import { type MouseEvent, useId, useState } from "react";

import { CaseSensitive, Monitor, PanelsTopLeft, Type } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PREFERENCE_REGISTRY } from "@/lib/preferences/preferences-config";
import { THEME_PRESET_OPTIONS } from "@/lib/preferences/theme";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { TypographyControls } from "./typography-controls";

function PreferenceStatus() {
  const { failed, flush } = usePreferencesStore(useShallow(({ failed, flush }) => ({ failed, flush })));
  function retry({ currentTarget, detail }: MouseEvent<HTMLButtonElement>) {
    const panel = currentTarget.closest('[role="dialog"]');
    const keyboard = detail === 0 && document.activeElement === currentTarget;
    flush();
    if (!keyboard || !panel) return;
    // 仅在重试按钮已移除且焦点丢失时回到当前标签。
    requestAnimationFrame(() => {
      if (panel.isConnected && !currentTarget.isConnected && document.activeElement === document.body) {
        panel.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
      }
    });
  }

  return (
    <div className="preference-heading flex flex-wrap items-center justify-between gap-1" data-failed={failed}>
      <h2 className="text-sm font-semibold">偏好设置</h2>
      <div role="status" className="text-muted-foreground flex items-center gap-1.5 text-xs">
        {failed ? (
          <>
            <span className="text-destructive">保存失败</span>
            <Button type="button" variant="outline" size="xs" onClick={retry}>
              重试
            </Button>
          </>
        ) : (
          <>
            <Monitor className="size-3.5" />
            保存在本机
          </>
        )}
      </div>
    </div>
  );
}

export function LayoutControls() {
  const id = useId();
  const [tab, setTab] = useState("typography");
  const { values, resolvedThemeMode, setPreference, resetPreferences } = usePreferencesStore(
    useShallow((state) => ({
      values: state.values,
      resolvedThemeMode: state.resolvedThemeMode,
      setPreference: state.setPreference,
      resetPreferences: state.resetPreferences,
    })),
  );

  const {
    theme_mode: themeMode,
    theme_preset: themePreset,
    content_layout: contentLayout,
    navbar_style: navbarStyle,
    sidebar_variant: variant,
    sidebar_collapsible: collapsible,
  } = values;

  const onThemePresetChange = (value: string) => {
    const preset = PREFERENCE_REGISTRY.theme_preset.values.find((preset) => preset === value);
    if (!preset) return;
    setPreference("theme_preset", preset);
  };

  const onThemeModeChange = (value: string) => {
    const mode = PREFERENCE_REGISTRY.theme_mode.values.find((mode) => mode === value);
    if (!mode) return;
    setPreference("theme_mode", mode);
  };

  const onContentLayoutChange = (value: string) => {
    const layout = PREFERENCE_REGISTRY.content_layout.values.find((layout) => layout === value);
    if (!layout) return;
    setPreference("content_layout", layout);
  };

  const onNavbarStyleChange = (value: string) => {
    const style = PREFERENCE_REGISTRY.navbar_style.values.find((style) => style === value);
    if (!style) return;
    setPreference("navbar_style", style);
  };

  const onSidebarStyleChange = (value: string) => {
    const variant = PREFERENCE_REGISTRY.sidebar_variant.values.find((variant) => variant === value);
    if (!variant) return;
    setPreference("sidebar_variant", variant);
  };

  const onSidebarCollapseModeChange = (value: string) => {
    const collapsible = PREFERENCE_REGISTRY.sidebar_collapsible.values.find((collapsible) => collapsible === value);
    if (!collapsible) return;
    setPreference("sidebar_collapsible", collapsible);
  };

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) setTab("typography");
      }}
    >
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label="布局设置" title="字体、主题与布局">
          <CaseSensitive className="size-5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="偏好设置"
        collisionPadding={8}
        onFocus={({ currentTarget: panel, target }) => {
          // 首尾循环会禁止浏览器滚动，只在面板内为键盘焦点留出焦点环空间。
          if (
            !panel.contains(target) ||
            !target.matches("button:focus-visible:not([role=combobox])") ||
            panel.scrollHeight <= panel.clientHeight
          ) {
            return;
          }
          const bounds = panel.getBoundingClientRect();
          const box = target.getBoundingClientRect();
          if (box.top < bounds.top + 4) panel.scrollTop += box.top - bounds.top - 4;
          else if (box.bottom > bounds.bottom - 4) panel.scrollTop += box.bottom - bounds.bottom + 4;
        }}
        className="dashboard-preferences max-h-(--radix-popover-content-available-height) w-84 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain p-3.5"
      >
        <PreferenceStatus />
        <Tabs
          value={tab}
          onValueChange={setTab}
          className="min-w-0 gap-3.5 **:data-[slot=toggle-group]:w-full **:data-[slot=toggle-group-item]:flex-1 **:data-[slot=toggle-group-item]:text-xs"
        >
          {/* 首次打开和鼠标切换后都只让当前标签参与 Tab 循环，跳过无轮廓的外层。 */}
          <TabsList aria-label="设置分类" tabIndex={-1} className="w-full">
            <TabsTrigger value="typography" tabIndex={tab === "typography" ? 0 : -1} className="text-xs">
              <Type data-icon="inline-start" />
              字体与字号
            </TabsTrigger>
            <TabsTrigger value="appearance" tabIndex={tab === "appearance" ? 0 : -1} className="text-xs">
              <PanelsTopLeft data-icon="inline-start" />
              主题与布局
            </TabsTrigger>
          </TabsList>
          <TabsContent
            value="typography"
            className="focus-visible:outline-ring min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid"
          >
            <TypographyControls />
          </TabsContent>
          <TabsContent
            value="appearance"
            className="focus-visible:outline-ring min-w-0 space-y-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid"
          >
            <div className="space-y-1">
              <Label id={`${id}-preset`} className="text-xs font-medium">
                主题预设
              </Label>
              <Select value={themePreset} onValueChange={onThemePresetChange}>
                <SelectTrigger size="sm" className="w-full text-xs" aria-label="主题预设">
                  <SelectValue placeholder="预设" />
                </SelectTrigger>
                <SelectContent aria-labelledby={`${id}-preset`}>
                  <SelectGroup aria-labelledby={`${id}-preset`}>
                    {THEME_PRESET_OPTIONS.map((preset) => (
                      <SelectItem key={preset.value} className="text-xs" value={preset.value}>
                        <span
                          className="size-2.5 rounded-full"
                          style={{
                            backgroundColor: resolvedThemeMode === "dark" ? preset.primary.dark : preset.primary.light,
                          }}
                        />
                        {preset.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label id={`${id}-mode`} className="text-xs font-medium">
                显示主题
              </Label>
              <ToggleGroup
                aria-labelledby={`${id}-mode`}
                size="sm"
                spacing={0}
                variant="outline"
                type="single"
                value={themeMode}
                onValueChange={onThemeModeChange}
              >
                <ToggleGroupItem value="light" aria-label="切换到浅色主题">
                  浅色
                </ToggleGroupItem>
                <ToggleGroupItem value="dark" aria-label="切换到深色主题">
                  深色
                </ToggleGroupItem>
                <ToggleGroupItem value="system" aria-label="跟随系统主题">
                  跟随系统
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="space-y-1">
              <Label id={`${id}-layout`} className="text-xs font-medium">
                页面布局
              </Label>
              <ToggleGroup
                aria-labelledby={`${id}-layout`}
                size="sm"
                spacing={0}
                variant="outline"
                type="single"
                value={contentLayout}
                onValueChange={onContentLayoutChange}
              >
                <ToggleGroupItem value="centered" aria-label="切换到居中布局">
                  居中
                </ToggleGroupItem>
                <ToggleGroupItem value="full-width" aria-label="切换到全宽布局">
                  全宽
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="space-y-1">
              <Label id={`${id}-navbar`} className="text-xs font-medium">
                导航栏行为
              </Label>
              <ToggleGroup
                aria-labelledby={`${id}-navbar`}
                size="sm"
                spacing={0}
                variant="outline"
                type="single"
                value={navbarStyle}
                onValueChange={onNavbarStyleChange}
              >
                <ToggleGroupItem value="sticky" aria-label="固定导航栏">
                  固定
                </ToggleGroupItem>
                <ToggleGroupItem value="scroll" aria-label="导航栏随页面滚动">
                  随页面滚动
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="space-y-1">
              <Label id={`${id}-sidebar`} className="text-xs font-medium">
                侧栏样式
              </Label>
              <ToggleGroup
                aria-labelledby={`${id}-sidebar`}
                size="sm"
                spacing={0}
                variant="outline"
                type="single"
                value={variant}
                onValueChange={onSidebarStyleChange}
              >
                <ToggleGroupItem value="inset" aria-label="切换到内嵌侧栏">
                  内嵌
                </ToggleGroupItem>
                <ToggleGroupItem value="sidebar" aria-label="切换侧栏">
                  侧栏
                </ToggleGroupItem>
                <ToggleGroupItem value="floating" aria-label="切换到浮动侧栏">
                  浮动
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="space-y-1">
              <Label id={`${id}-collapse`} className="text-xs font-medium">
                侧栏收起方式
              </Label>
              <ToggleGroup
                aria-labelledby={`${id}-collapse`}
                size="sm"
                spacing={0}
                variant="outline"
                type="single"
                value={collapsible}
                onValueChange={onSidebarCollapseModeChange}
              >
                <ToggleGroupItem value="icon" aria-label="收起后显示图标">
                  图标
                </ToggleGroupItem>
                <ToggleGroupItem value="offcanvas" aria-label="收起后隐藏侧栏">
                  移出画面
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full text-xs"
              onClick={() => resetPreferences()}
            >
              恢复默认设置
            </Button>
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
