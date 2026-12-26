import type { ReactNode } from "react";

import { PreferenceSidebar } from "@/components/preference-sidebar";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";

import "@fontsource-variable/noto-sans-sc/wght.css";
import "@fontsource-variable/noto-serif-sc/wght.css";
import "lxgw-wenkai-screen-webfont/lxgwwenkaiscreen.css";
import "./_components/dashboard.css";

import { LayoutControls } from "./_components/header/layout-controls";
import { RoleMenu } from "./_components/header/role-menu";
import { SearchDialog } from "./_components/header/search-dialog";
import { StationSelect } from "./_components/header/station-select";
import { ThemeSwitcher } from "./_components/header/theme-switcher";
import { WorkbenchTools } from "./_components/header/workbench-tools";
import { ScopeProvider, StationContent } from "./_components/scope";
import { AppSidebar } from "./_components/sidebar/app-sidebar";
import { SectionNavigation, SectionProvider } from "./_components/sidebar/section-navigation";
import styles from "./_components/sidebar/sidebar.module.css";
import { MenuApplicationProvider } from "./_components/workspace/menu-application";
import { WorkspaceProvider } from "./_components/workspace/workspace";
import { WorkspaceTabs } from "./_components/workspace/workspace-tabs";

export default function Layout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <PreferenceSidebar className={styles.shell}>
      <WorkspaceProvider>
        <ScopeProvider>
          <MenuApplicationProvider>
            <SectionProvider>
              <AppSidebar />
              <SidebarInset className="min-w-0 overflow-x-clip peer-data-[variant=inset]:border">
                <header className="[html[data-navbar-style=sticky]_&]:bg-background/95 flex min-w-0 shrink-0 flex-col rounded-t-[inherit] border-b [html[data-navbar-style=sticky]_&]:sticky [html[data-navbar-style=sticky]_&]:top-0 [html[data-navbar-style=sticky]_&]:z-40 [html[data-navbar-style=sticky]_&]:backdrop-blur-md">
                  <div className="workspace-frame @container/toolbar flex flex-wrap items-center gap-x-1 px-2 sm:px-4 md:px-6">
                    <div className="flex h-12 items-center gap-1 lg:gap-2">
                      <SidebarTrigger aria-label="切换侧栏" className="-ml-1" />
                      <Separator
                        orientation="vertical"
                        className="mx-1 hidden data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center md:flex"
                      />
                    </div>
                    <SectionNavigation />
                    <div className="flex min-w-20 flex-1 items-center gap-1 lg:gap-2">
                      <StationSelect />
                      <SearchDialog />
                    </div>
                    <div className="ml-auto flex min-h-10 max-w-full flex-wrap items-center justify-end gap-0 sm:gap-1">
                      <span className="bg-muted text-muted-foreground mr-2 hidden items-center gap-1.5 rounded-md px-2 py-1 text-xs @3xl/toolbar:flex">
                        虚构演示数据
                      </span>
                      <WorkbenchTools />
                      <LayoutControls />
                      <ThemeSwitcher />
                      <Separator
                        orientation="vertical"
                        className="mx-1 hidden data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center sm:flex"
                      />
                      <RoleMenu />
                    </div>
                  </div>
                  <WorkspaceTabs />
                </header>
                <div className="workspace-frame min-h-0 flex-1 p-4 md:p-6">
                  <StationContent>{children}</StationContent>
                </div>
              </SidebarInset>
            </SectionProvider>
          </MenuApplicationProvider>
        </ScopeProvider>
      </WorkspaceProvider>
    </PreferenceSidebar>
  );
}
