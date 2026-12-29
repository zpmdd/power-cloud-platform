import type { ReactNode } from "react";

import type { Metadata } from "next";

import { TooltipProvider } from "@/components/ui/tooltip";
import { chineseFontOptions } from "@/lib/fonts/options";
import { fontOptions, fontVars } from "@/lib/fonts/registry";
import { PREFERENCE_DEFAULTS } from "@/lib/preferences/preferences-config";
import { DARK_THEME_PRESET, themeMode } from "@/lib/preferences/theme";
import { ThemeBootScript } from "@/scripts/theme-boot";
import { PreferencesStoreProvider } from "@/stores/preferences/preferences-provider";

import "./globals.css";

// Only compiled registry entries enter these rules. The boot script picks a key before first paint.
const fontRules = [
  ...fontOptions.map(
    ({ key, family, stack }) =>
      `html:where([data-font="${key}"]) body { --font-sans: ${stack}; --font-latin: ${family}; }`,
  ),
  ...chineseFontOptions.map(({ key, family }) => `html[data-font-zh="${key}"] body { --font-zh: ${family}; }`),
].join("\n");

// The boot script restores valid attributes. Derive the dark palette in the same head, before paint.
const presetMode = `(function(root) {
  if (root.dataset.themePreset === ${JSON.stringify(DARK_THEME_PRESET)}) {
    root.dataset.themeMode = "dark";
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  }
})(document.documentElement);`;

export const metadata: Metadata = {
  title: { default: "电力云平台", template: "%s · 电力云平台" },
  description: "生产月报与日报对账、巡检管理和站点设备档案。使用虚构演示数据。",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const {
    theme_preset,
    content_layout,
    navbar_style,
    sidebar_variant,
    sidebar_collapsible,
    font,
    font_zh,
    font_latin_mode,
    font_size,
  } = PREFERENCE_DEFAULTS;
  return (
    <html
      lang="zh-CN"
      data-theme-mode={themeMode(theme_preset)}
      data-theme-preset={theme_preset}
      data-content-layout={content_layout}
      data-navbar-style={navbar_style}
      data-sidebar-variant={sidebar_variant}
      data-sidebar-collapsible={sidebar_collapsible}
      data-font={font}
      data-font-zh={font_zh}
      data-font-latin-mode={font_latin_mode}
      data-font-size={font_size}
      suppressHydrationWarning
    >
      <head>
        <style>{`@layer utilities { ${fontRules} }`}</style>
        <ThemeBootScript useGuest />
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: only the registered preset key enters this script */}
        <script dangerouslySetInnerHTML={{ __html: presetMode }} />
      </head>
      <body className={`${fontVars} min-h-screen antialiased`}>
        <TooltipProvider>
          <PreferencesStoreProvider>{children}</PreferencesStoreProvider>
        </TooltipProvider>
      </body>
    </html>
  );
}
