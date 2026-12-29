export const DARK_THEME_PRESET = "obsidian-blue";

export const THEME_PRESET_OPTIONS = [
  { value: "haiyue-blue", label: "海岳蓝", primary: "#315f86" },
  { value: "spruce-green", label: "云杉青", primary: "#00695e" },
  { value: DARK_THEME_PRESET, label: "曜石蓝", primary: "#8cc8ff" },
] as const;

export const THEME_PRESET_VALUES = THEME_PRESET_OPTIONS.map((preset) => preset.value);
export type ThemePreset = (typeof THEME_PRESET_VALUES)[number];
export type ResolvedThemeMode = "light" | "dark";

export function themeMode(preset: ThemePreset): ResolvedThemeMode {
  return preset === DARK_THEME_PRESET ? "dark" : "light";
}
