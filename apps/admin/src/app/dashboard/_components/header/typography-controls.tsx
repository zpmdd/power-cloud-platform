"use client";

import { type ReactNode, useId } from "react";

import { RotateCcw } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { chineseFontOptions } from "@/lib/fonts/options";
import { fontOptions } from "@/lib/fonts/registry";
import { PREFERENCE_DEFAULTS, PREFERENCE_REGISTRY } from "@/lib/preferences/preferences-config";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

type Typeface<Key extends string> = { key: Key; label: string; family: string };

function FontPicker<Key extends string>({
  id,
  label,
  value,
  options,
  sample,
  onChange,
}: {
  id?: string;
  label: string;
  value: Key;
  options: readonly Typeface<Key>[];
  sample: ReactNode;
  onChange: (key: Key) => void;
}) {
  const selected = options.find((option) => option.key === value);
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const option = options.find(({ key }) => key === next);
        if (option) onChange(option.key);
      }}
    >
      <SelectTrigger id={id} aria-label={label} className="w-full min-w-0 text-[length:var(--work-body)]">
        <SelectValue>
          <span style={{ fontFamily: selected?.family }}>{selected?.label}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="start"
        collisionPadding={8}
        className="max-h-[min(19rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width)"
      >
        <SelectGroup aria-label={label} className="@container/samples">
          {options.map((option) => (
            <SelectItem
              key={option.key}
              value={option.key}
              textValue={option.label}
              className="py-1.5 wrap-anywhere *:last:min-w-0 *:last:flex-1 *:last:flex-wrap *:last:justify-between *:last:gap-y-0.5"
            >
              <span className="font-medium text-[length:var(--work-label)]">{option.label}</span>
              <span aria-hidden="true" className="text-base whitespace-nowrap" style={{ fontFamily: option.family }}>
                {sample}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

const typographyKeys = ["font_zh", "font", "font_latin_mode", "font_size"] as const;

export function TypographyControls() {
  const chineseId = useId();
  const { values, setPreference, resetPreferences } = usePreferencesStore(
    useShallow(({ values, setPreference, resetPreferences }) => ({ values, setPreference, resetPreferences })),
  );
  const { font, font_zh: chinese, font_latin_mode: mode, font_size: size } = values;
  const defaults = typographyKeys.every((key) => values[key] === PREFERENCE_DEFAULTS[key]);

  return (
    <div className="typography-options flex min-w-0 flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={chineseId} className="text-xs">
          中文字体
        </Label>
        <FontPicker
          id={chineseId}
          label="中文字体"
          value={chinese}
          options={chineseFontOptions}
          sample={
            <>
              数据<span className="hidden @min-[14rem]/samples:inline">分析</span> 123
            </>
          }
          onChange={(key) => setPreference("font_zh", key)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="block text-xs font-medium">英文与数字</span>
        <ToggleGroup
          aria-label="英文与数字"
          type="single"
          spacing={0}
          variant="outline"
          value={mode}
          onValueChange={(next) => {
            if (next === "follow" || next === "independent") setPreference("font_latin_mode", next);
          }}
        >
          <ToggleGroupItem value="follow">跟随中文</ToggleGroupItem>
          <ToggleGroupItem value="independent">单独设置</ToggleGroupItem>
        </ToggleGroup>
        {mode === "independent" && (
          <FontPicker
            label="英文字体"
            value={font}
            options={fontOptions}
            sample={
              <>
                A<span className="hidden @min-[14rem]/samples:inline">a 012</span>3
              </>
            }
            onChange={(key) => setPreference("font", key)}
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[length:var(--work-label)]">字体大小</span>
          <span className="text-xs text-(--axis-ink) tabular-nums">
            {size === PREFERENCE_DEFAULTS.font_size && "默认 · "}
            {{ small: "100%", medium: "112.5%", large: "125%" }[size]}
          </span>
        </div>
        <ToggleGroup
          aria-label="字体大小"
          type="single"
          spacing={0}
          variant="outline"
          value={size}
          onValueChange={(next) => {
            const value = PREFERENCE_REGISTRY.font_size.values.find((item) => item === next);
            if (value) setPreference("font_size", value);
          }}
        >
          <ToggleGroupItem value="small" aria-label="小">
            <span className="text-xs">小</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="medium" aria-label="中">
            <span className="text-sm">中</span>
          </ToggleGroupItem>
          <ToggleGroupItem value="large" aria-label="大">
            <span className="text-base">大</span>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="font-medium text-[length:var(--work-label)]">实时预览</span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-muted-foreground"
            disabled={defaults}
            onClick={() => resetPreferences(typographyKeys)}
          >
            <RotateCcw data-icon="inline-start" />
            恢复默认字体
          </Button>
        </div>
        <fieldset aria-label="字体预览" className="bg-muted/35 space-y-1 rounded-lg border px-3 py-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span lang="zh-CN" className="text-base font-medium">
              发电量（虚构）
            </span>
            <span lang="en" className="text-muted-foreground text-sm">
              Generation
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums">
            <strong className="text-xl font-semibold tracking-tight">128,560 kWh</strong>
            <span className="text-sm font-medium text-(--series-secondary)">+12.8%</span>
          </div>
          <p className="text-muted-foreground text-xs tabular-nums">2026 年 11 月 12 日</p>
        </fieldset>
      </div>
    </div>
  );
}
