"use client";

import { RotateCcw, Search, X, Zap } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { NavigationSidebar } from "@/components/navigation-sidebar";
import { Button } from "@/components/ui/button";
import { SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { homeHref } from "../workspace/business";
import { useMenuApplication } from "../workspace/menu-application";
import { useWorkspace, WorkspaceLink } from "../workspace/workspace";
import { NavMain } from "./nav-main";
import { ResizeHandle } from "./resize-handle";
import styles from "./sidebar.module.css";

export function AppSidebar() {
  const { variant, collapsible, indexed } = usePreferencesStore(
    useShallow(({ values }) => ({
      variant: values.sidebar_variant,
      indexed: String(values.theme_preset) === "spruce-green",
      collapsible: values.sidebar_collapsible,
    })),
  );
  const { isMobile, setOpenMobile, open } = useSidebar();
  const split = indexed && (isMobile || open);
  const { setSearchOpen } = useWorkspace();
  const menu = useMenuApplication();

  return (
    <NavigationSidebar label="电力云平台导航" variant={variant} collapsible={collapsible}>
      <div className={styles.panel} data-index={split}>
        <SidebarHeader className={`${styles.section} gap-0 p-0 pb-2`}>
          <div className="flex items-center">
            <WorkspaceLink
              prefetch={false}
              href={homeHref}
              aria-label="电力云平台"
              className={styles.brand}
              onNavigate={() => setOpenMobile(false)}
            >
              <span className={styles.mark}>
                <Zap aria-hidden="true" size={21} strokeWidth={2.25} />
              </span>
              <span className={styles.long}>电力云平台</span>
            </WorkspaceLink>
            {isMobile && (
              <Button
                size="icon-sm"
                className="mr-2"
                variant="ghost"
                aria-label="关闭侧栏"
                onClick={() => setOpenMobile(false)}
              >
                <X />
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            className={styles.find}
            aria-label="搜索功能与最近访问"
            title="搜索功能与最近访问（⌘ K 或 Ctrl K）"
            aria-keyshortcuts="Meta+k Control+k"
            onClick={() => {
              setOpenMobile(false);
              setSearchOpen(true);
            }}
          >
            <Search />
            <span className={styles.long}>搜索功能</span>
            <kbd className={styles.long}>⌘ K</kbd>
          </Button>
        </SidebarHeader>
        <NavMain split={split} />
        {menu?.status?.stored && (
          <SidebarFooter className={`${styles.section} border-t p-0 pb-2`}>
            <Button
              variant="ghost"
              className={`${styles.find} mt-2`}
              aria-label="恢复默认导航"
              title={`${menu.status.error ?? "只影响本站当前身份的本机导航"} 恢复默认导航`}
              onClick={menu.restore}
            >
              <RotateCcw />
              <span className={styles.long}>{menu.status.layout ? "恢复默认" : "清除本机导航设置"}</span>
              {menu.status.layout && (
                <span className={`${styles.long} ml-auto truncate text-xs tabular-nums`}>
                  本机 V{menu.status.layout.version}
                </span>
              )}
            </Button>
          </SidebarFooter>
        )}
      </div>
      <ResizeHandle />
    </NavigationSidebar>
  );
}
