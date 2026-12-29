import type { ReactNode } from "react";

import { PreferenceSidebar } from "@/components/preference-sidebar";
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";

import "@fontsource-variable/noto-sans-sc/wght.css";
import "@fontsource-variable/noto-serif-sc/wght.css";
import "lxgw-wenkai-screen-webfont/lxgwwenkaiscreen.css";
import "./_components/dashboard.css";
import "./_components/workspace/frame.css";

import { LayoutControls } from "./_components/header/layout-controls";
import { RoleMenu } from "./_components/header/role-menu";
import { SearchDialog } from "./_components/header/search-dialog";
import { StationSelect } from "./_components/header/station-select";
import { ThemeSwitcher } from "./_components/header/theme-switcher";
import { WorkbenchTools } from "./_components/header/workbench-tools";
import { ScopeProvider, StationContent } from "./_components/scope";
import { AppSidebar } from "./_components/sidebar/app-sidebar";
import { Breadcrumbs, SectionProvider } from "./_components/sidebar/section-navigation";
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
                <header className="workbench-header min-w-0 shrink-0 rounded-t-[inherit] [html[data-navbar-style=sticky]_&]:sticky [html[data-navbar-style=sticky]_&]:top-0 [html[data-navbar-style=sticky]_&]:z-40">
                  <div className="workspace-frame workbench-toolbar">
                    <div className="workbench-location">
                      <SidebarTrigger aria-label="切换侧栏" />
                      <Breadcrumbs />
                    </div>
                    <div className="workbench-context">
                      <StationSelect />
                      <span className="workbench-demo" title="虚构演示数据">
                        虚构演示
                      </span>
                    </div>
                    <div className="workbench-actions">
                      <WorkbenchTools>
                        <LayoutControls />
                      </WorkbenchTools>
                      <div className="flex shrink-0">
                        <ThemeSwitcher />
                      </div>
                      <RoleMenu />
                    </div>
                    <WorkspaceTabs />
                    <SearchDialog />
                  </div>
                </header>
                <div className="workspace-frame workbench-content min-h-0 flex-1">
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
