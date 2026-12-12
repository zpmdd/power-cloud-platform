"use client";

import { createContext, use, useEffect, useLayoutEffect, useState } from "react";

import { Toaster } from "sonner";
import { type StoreApi, useStore } from "zustand";

import { GUEST_PREFERENCES_KEY } from "@/lib/preferences/preferences-config";
import { applyThemeMode, subscribeToSystemTheme } from "@/lib/preferences/theme-utils";

import { createPreferencesStore, type PreferencesState } from "./preferences-store";

const PreferencesStoreContext = createContext<StoreApi<PreferencesState> | null>(null);

export function PreferencesStoreProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(createPreferencesStore);
  const mode = useStore(store, (state) => state.values.theme_mode);
  const theme = useStore(store, (state) => state.resolvedThemeMode);

  useLayoutEffect(() => {
    const { refresh } = store.getState();
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === GUEST_PREFERENCES_KEY || event.key === null) refresh();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);

  useEffect(() => {
    if (mode !== "system") return;
    function resolve() {
      store.setState({ resolvedThemeMode: applyThemeMode("system") });
    }
    resolve();
    return subscribeToSystemTheme(resolve);
  }, [mode, store]);

  return (
    <PreferencesStoreContext.Provider value={store}>
      {children}
      <Toaster theme={theme} containerAriaLabel="通知" richColors closeButton />
    </PreferencesStoreContext.Provider>
  );
}

export function usePreferencesStore<T>(selector: (state: PreferencesState) => T): T {
  const store = use(PreferencesStoreContext);
  if (!store) throw new Error("缺少偏好设置上下文");
  return useStore(store, selector);
}
