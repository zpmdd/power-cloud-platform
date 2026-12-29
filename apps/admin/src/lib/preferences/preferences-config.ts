import { chineseFontKeys, fontKeys } from "@/lib/fonts/options";

import {
  CONTENT_LAYOUT_VALUES,
  NAVBAR_STYLE_VALUES,
  SIDEBAR_COLLAPSIBLE_VALUES,
  SIDEBAR_VARIANT_VALUES,
} from "./layout";
import { THEME_MODE_VALUES, THEME_PRESET_VALUES } from "./theme";

// The same allowlist governs the early theme script, local storage and in-page changes.
function definePreference<const Values extends readonly string[]>(definition: {
  values: Values;
  defaultValue: Values[number];
  attribute: `data-${string}`;
}) {
  return definition;
}

const expanded = { values: [true, false], defaultValue: true } as const;
export const GUEST_PREFERENCES_KEY = "power-cloud.preferences.v1";

export const PREFERENCE_REGISTRY = {
  theme_mode: definePreference({
    values: THEME_MODE_VALUES,
    defaultValue: "light",
    attribute: "data-theme-mode",
  }),

  theme_preset: definePreference({
    values: THEME_PRESET_VALUES,
    defaultValue: "government-blue",
    attribute: "data-theme-preset",
  }),

  font: definePreference({
    values: fontKeys,
    defaultValue: "geist",
    attribute: "data-font",
  }),

  font_zh: definePreference({
    values: chineseFontKeys,
    defaultValue: "system",
    attribute: "data-font-zh",
  }),

  font_latin_mode: definePreference({
    values: ["independent", "follow"],
    defaultValue: "independent",
    attribute: "data-font-latin-mode",
  }),

  font_size: definePreference({
    values: ["small", "medium", "large"],
    defaultValue: "large",
    attribute: "data-font-size",
  }),

  content_layout: definePreference({
    values: CONTENT_LAYOUT_VALUES,
    defaultValue: "full-width",
    attribute: "data-content-layout",
  }),

  navbar_style: definePreference({
    values: NAVBAR_STYLE_VALUES,
    defaultValue: "sticky",
    attribute: "data-navbar-style",
  }),

  sidebar_variant: definePreference({
    values: SIDEBAR_VARIANT_VALUES,
    defaultValue: "sidebar",
    attribute: "data-sidebar-variant",
  }),

  sidebar_collapsible: definePreference({
    values: SIDEBAR_COLLAPSIBLE_VALUES,
    defaultValue: "icon",
    attribute: "data-sidebar-collapsible",
  }),

  sidebar_open: expanded,
  sidebar_width: { min: 116, max: 320, defaultValue: 236 },
} as const;

export type PreferenceKey = keyof typeof PREFERENCE_REGISTRY;
type ValueOf<Definition> = Definition extends { values: readonly (infer Value)[] } ? Value : number;
export type PreferenceValueMap = {
  -readonly [K in PreferenceKey]: ValueOf<(typeof PREFERENCE_REGISTRY)[K]>;
};
export type PreferenceChanges = Partial<PreferenceValueMap>;
export const PREFERENCE_KEYS = Object.freeze(Object.keys(PREFERENCE_REGISTRY) as PreferenceKey[]);

export const PREFERENCE_DEFAULTS = Object.fromEntries(
  PREFERENCE_KEYS.map((key) => [key, PREFERENCE_REGISTRY[key].defaultValue]),
) as PreferenceValueMap;

export function validPreference(key: PreferenceKey, value: unknown): boolean {
  const definition = PREFERENCE_REGISTRY[key];
  if ("values" in definition) return (definition.values as readonly unknown[]).includes(value);
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= definition.min &&
    value <= definition.max &&
    (key !== "sidebar_width" || Number.isInteger(value))
  );
}

export function preferenceChanges(raw: unknown): PreferenceChanges {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const entries = Object.entries(raw).filter(
    ([key, value]) => Object.hasOwn(PREFERENCE_REGISTRY, key) && validPreference(key as PreferenceKey, value),
  );
  return Object.fromEntries(entries) as PreferenceChanges;
}

export function normalizePreferences(raw: unknown): PreferenceValueMap {
  return { ...PREFERENCE_DEFAULTS, ...preferenceChanges(raw) };
}
