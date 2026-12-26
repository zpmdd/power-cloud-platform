"use client";

import { Suspense, useLayoutEffect, useRef, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { useStation } from "../../_components/scope";
import { Empty } from "../../_components/state";
import { MenuDestination, useMenuApplication } from "../../_components/workspace/menu-application";
import { DeviceRegister } from "../device-register";

const reserved = [
  ["aerial", "航巡演练"],
  ["imagery", "影像判读"],
  ["report", "航巡报告"],
] as const;

export function DeviceTabs() {
  const { mayLeave } = useStation();
  const menu = useMenuApplication();
  const tabList = useRef<HTMLDivElement>(null);
  const searchTab = useRef<string | undefined>(undefined);
  const [view, setView] = useState("devices");

  function cancelSearch() {
    // 切去其他页面时，旧页的交互不能撤销新页面的定位。
    if (window.location.pathname === "/dashboard/devices" && window.location.search.startsWith("?menu=search-")) {
      menu?.prepareSearch();
    }
  }

  function show(next: string, fromSearch = false) {
    if (!fromSearch) cancelSearch();
    // 菜单核对期间可能新增了待确认或未保存的输入。
    if (next === view || !mayLeave()) return;
    searchTab.current = fromSearch ? next : undefined;
    setView(next);
  }

  useLayoutEffect(() => {
    if (searchTab.current !== view) return;
    searchTab.current = undefined;
    const list = tabList.current;
    if (list?.querySelector('[role="tab"][aria-selected="false"]:focus')) {
      list.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
  }, [view]);

  return (
    <Tabs className="min-w-0 gap-4" value={view} onValueChange={show}>
      <Suspense fallback={null}>
        <MenuDestination section="devices" onSelect={(next) => show(next, true)} />
      </Suspense>
      <TabsList ref={tabList} aria-label="设备台账模块" className="h-auto max-w-full flex-wrap">
        <TabsTrigger value="devices">设备台账</TabsTrigger>
        {reserved.map(([key, label]) => (
          <TabsTrigger key={key} value={key}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="devices" className="min-w-0">
        <DeviceRegister onChoose={cancelSearch} />
      </TabsContent>
      {reserved.map(([key, label]) => (
        <TabsContent key={key} value={key} className="panel min-w-0">
          <Empty>{label}为无人机模块预留页面，暂未开放。</Empty>
        </TabsContent>
      ))}
    </Tabs>
  );
}
