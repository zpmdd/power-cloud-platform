"use client";

import { PREFERENCE_KEYS, PREFERENCE_REGISTRY, type PreferenceValueMap } from "./preferences-config";
import { type ResolvedThemeMode, themeMode } from "./theme";

export function applyPreferences(values: PreferenceValueMap): ResolvedThemeMode {
  const root = document.documentElement;
  const mode = themeMode(values.theme_preset);
  if (root.getAttribute("data-theme-preset") !== values.theme_preset) {
    root.classList.add("disable-transitions");
    requestAnimationFrame(() => root.classList.remove("disable-transitions"));
  }
  for (const key of PREFERENCE_KEYS) {
    const definition = PREFERENCE_REGISTRY[key];
    if (!("attribute" in definition)) continue;
    const value = String(values[key]);
    if (root.getAttribute(definition.attribute) !== value) root.setAttribute(definition.attribute, value);
  }
  if (root.getAttribute("data-theme-mode") !== mode || root.classList.contains("dark") !== (mode === "dark")) {
    root.setAttribute("data-theme-mode", mode);
    root.classList.toggle("dark", mode === "dark");
    root.style.colorScheme = mode;
  }
  return mode;
}
