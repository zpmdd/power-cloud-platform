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
import type { ResolvedThemeMode } from "@/lib/preferences/theme";

export type PreferencesState = {
  values: PreferenceValueMap;
  resolvedThemeMode: ResolvedThemeMode;
  failed: boolean;
  refresh: () => void;
  flush: () => void;
  setPreference: <K extends PreferenceKey>(key: K, value: PreferenceValueMap[K]) => void;
  resetPreferences: (keys?: readonly PreferenceKey[]) => void;
};

function readSaved() {
  try {
    return normalizePreferences(JSON.parse(getLocalStorageValue(GUEST_PREFERENCES_KEY) ?? "null"));
  } catch {
    return PREFERENCE_DEFAULTS;
  }
}

export function createPreferencesStore() {
  return createStore<PreferencesState>()((set, get) => {
    function apply(values: PreferenceValueMap) {
      set({ values, resolvedThemeMode: applyPreferences(values) });
    }
    function flush() {
      set({ failed: !setLocalStorageValue(GUEST_PREFERENCES_KEY, JSON.stringify(get().values)) });
    }
    function change(patch: PreferenceChanges) {
      apply({ ...get().values, ...patch });
      flush();
    }
    return {
      values: PREFERENCE_DEFAULTS,
      resolvedThemeMode: "light",
      failed: false,
      refresh: () => apply(readSaved()),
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
