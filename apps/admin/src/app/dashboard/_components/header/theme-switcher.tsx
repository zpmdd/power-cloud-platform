"use client";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { THEME_PRESET_OPTIONS } from "@/lib/preferences/theme";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

function Swatch({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      className="ring-foreground/20 size-4 shrink-0 rounded-[4px] ring-1"
      style={{ backgroundColor: color }}
    />
  );
}

export function ThemeSwitcher({ inSettings = false }: { inSettings?: boolean }) {
  const value = usePreferencesStore((state) => state.values.theme_preset);
  const setPreference = usePreferencesStore((state) => state.setPreference);
  const current = THEME_PRESET_OPTIONS.find((preset) => preset.value === value) ?? THEME_PRESET_OPTIONS[0];

  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const preset = THEME_PRESET_OPTIONS.find((item) => item.value === next);
        if (preset) setPreference("theme_preset", preset.value);
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={`切换主题，当前${current.label}`}
        title={`切换主题，当前${current.label}`}
        className={inSettings ? "w-full text-[length:var(--work-body)]" : "theme-switcher"}
      >
        <SelectValue>
          <Swatch color="var(--primary)" />
          <span className="theme-name">{current.label}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end" collisionPadding={8} aria-label="主题">
        {THEME_PRESET_OPTIONS.map((preset) => (
          <SelectItem
            key={preset.value}
            value={preset.value}
            textValue={preset.label}
            className="min-h-10 cursor-pointer text-[length:var(--work-body)] data-[state=checked]:bg-(--row-selected) data-[state=checked]:font-semibold"
          >
            <Swatch color={preset.primary} />
            {preset.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
