"use client";

import Link from "next/link";

import { RotateCcw, Search, X, Zap } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { NavigationSidebar } from "@/components/navigation-sidebar";
import { Button } from "@/components/ui/button";
import { SidebarContent, SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";

import { RoleMenu } from "../header/role-menu";
import { useMenuApplication } from "../workspace/menu-application";
import { useWorkspace } from "../workspace/workspace";
import { NavMain } from "./nav-main";
import { ResizeHandle } from "./resize-handle";
import styles from "./sidebar.module.css";

const home = "/dashboard/energy";

export function AppSidebar() {
  const { variant, collapsible } = usePreferencesStore(
    useShallow(({ values }) => ({
      variant: values.sidebar_variant,
      collapsible: values.sidebar_collapsible,
    })),
  );
  const { isMobile, setOpenMobile } = useSidebar();
  const { setSearchOpen, openPage } = useWorkspace();
  const menu = useMenuApplication();

  return (
    <NavigationSidebar label="电力云平台导航" variant={variant} collapsible={collapsible}>
      <SidebarHeader className={`${styles.section} gap-0 p-0 pb-2`}>
        <div className="flex items-center">
          <Link
            prefetch={false}
            href={home}
            onNavigate={(event) => openPage(home, event)}
            aria-label="电力云平台"
            className={styles.brand}
            onClick={() => setOpenMobile(false)}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-blue-600 text-white shadow-sm">
              <Zap className="size-5 fill-current" />
            </span>
            <span className={styles.long}>电力云平台</span>
            <span className={styles.short}>电力云平台</span>
          </Link>
          {isMobile && (
            <Button
              size="icon-sm"
              className="mr-3"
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
          onClick={() => {
            setOpenMobile(false);
            setSearchOpen(true);
          }}
        >
          <Search />
          <span className={styles.long}>搜索功能</span>
          <span className={styles.short}>搜索</span>
          <kbd className={`${styles.long} bg-muted ml-auto rounded border px-1.5 text-[0.6875rem]`}>⌘ K</kbd>
        </Button>
      </SidebarHeader>
      <SidebarContent className={`${styles.section} overflow-x-hidden! overflow-y-auto!`}>
        <NavMain />
      </SidebarContent>
      <SidebarFooter className={`${styles.section} border-t p-0`}>
        {menu?.status?.stored && (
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
            <span className={styles.short}>恢复</span>
          </Button>
        )}
        <RoleMenu sidebar />
      </SidebarFooter>
      <ResizeHandle />
    </NavigationSidebar>
  );
}
