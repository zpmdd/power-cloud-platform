"use client";

import { PREFERENCE_KEYS, PREFERENCE_REGISTRY, type PreferenceValueMap } from "./preferences-config";
import type { ResolvedThemeMode } from "./theme";
import { applyThemeMode } from "./theme-utils";

export function applyPreferences(values: PreferenceValueMap): ResolvedThemeMode {
  const root = document.documentElement;
  for (const key of PREFERENCE_KEYS) {
    const definition = PREFERENCE_REGISTRY[key];
    if (!("attribute" in definition) || key === "theme_mode") continue;
    const value = String(values[key]);
    if (root.getAttribute(definition.attribute) !== value) root.setAttribute(definition.attribute, value);
  }
  if (root.getAttribute("data-theme-mode") === values.theme_mode) {
    return root.classList.contains("dark") ? "dark" : "light";
  }
  return applyThemeMode(values.theme_mode);
}
