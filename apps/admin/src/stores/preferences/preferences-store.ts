import { createStore } from "zustand/vanilla";

import { getLocalStorageValue, setLocalStorageValue } from "@/lib/local-storage.client";
import { applyPreferences } from "@/lib/preferences/preference-runtime";
import {
  GUEST_PREFERENCES_KEY,
  normalizePreferences,
  PREFERENCE_DEFAULTS,
  PREFERENCE_KEYS,
  type PreferenceChanges,
  type PreferenceKey,
  type PreferenceValueMap,
  validPreference,
} from "@/lib/preferences/preferences-config";
import { type ResolvedThemeMode, themeMode } from "@/lib/preferences/theme";

export type PreferencesState = {
  values: PreferenceValueMap;
  resolvedThemeMode: ResolvedThemeMode;
  failed: boolean;
  refresh: () => void;
  flush: () => void;
  setPreference: <K extends PreferenceKey>(key: K, value: PreferenceValueMap[K]) => void;
  resetPreferences: (keys?: readonly PreferenceKey[]) => void;
};

function readSaved(replaceAll = false) {
  const raw = getLocalStorageValue(GUEST_PREFERENCES_KEY);
  if (raw === undefined) return;
  if (raw === null || replaceAll) return PREFERENCE_DEFAULTS;
  try {
    return normalizePreferences(JSON.parse(raw));
  } catch {
    // 无法解析时保留原记录，仍允许用户明确恢复全部默认设置。
    return undefined;
  }
}

export function createPreferencesStore() {
  return createStore<PreferencesState>()((set, get) => {
    // 跨页通知可能晚于写入。只保留本页尚未落盘的字段，重试时重新读取其余偏好。
    let pending: PreferenceChanges | undefined;
    function apply(values: PreferenceValueMap) {
      set({ values, resolvedThemeMode: applyPreferences(values), failed: pending !== undefined });
    }
    function flush() {
      if (!pending) return;
      const saved = readSaved(Object.keys(pending).length === PREFERENCE_KEYS.length);
      const values = { ...(saved ?? get().values), ...pending };
      if (saved && setLocalStorageValue(GUEST_PREFERENCES_KEY, JSON.stringify(values))) pending = undefined;
      apply(values);
    }
    function change(patch: PreferenceChanges) {
      pending = { ...pending, ...patch };
      flush();
    }
    return {
      values: PREFERENCE_DEFAULTS,
      resolvedThemeMode: themeMode(PREFERENCE_DEFAULTS.theme_preset),
      failed: false,
      refresh: () => {
        const saved = readSaved();
        if (saved) apply({ ...saved, ...pending });
      },
      flush,
      setPreference: (key, value) => {
        if (validPreference(key, value) && get().values[key] !== value) change({ [key]: value });
      },
      resetPreferences: (keys = PREFERENCE_KEYS) => {
        change(Object.fromEntries(keys.map((key) => [key, PREFERENCE_DEFAULTS[key]])));
      },
    };
  });
}
