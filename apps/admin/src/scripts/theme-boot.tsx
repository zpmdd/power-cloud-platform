import { GUEST_PREFERENCES_KEY, PREFERENCE_REGISTRY } from "@/lib/preferences/preferences-config";

// Apply the saved local layout and theme before first paint.
export function ThemeBootScript({ useGuest }: { useGuest: boolean }) {
  const code = `
    (function () {
      var root = document.documentElement;
      if (${useGuest}) {
        try {
          var registry = ${JSON.stringify(PREFERENCE_REGISTRY)};
          var stored = JSON.parse(localStorage.getItem(${JSON.stringify(GUEST_PREFERENCES_KEY)}) || "null");
          if (stored && typeof stored === "object") {
            Object.keys(registry).forEach(function(key) {
              var entry = registry[key];
              if (entry.attribute && entry.values.indexOf(stored[key]) >= 0) {
                root.setAttribute(entry.attribute, stored[key]);
              }
            });
          }
        } catch {
          // Unavailable local storage should not prevent resolving the system theme.
        }
      }
      var mode = root.getAttribute("data-theme-mode");
      var dark = mode === "dark" || (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      root.classList.toggle("dark", dark);
      root.style.colorScheme = dark ? "dark" : "light";
    })();
  `;
  /* biome-ignore lint/security/noDangerouslySetInnerHtml: only build-time constants and a boolean enter this script */
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
