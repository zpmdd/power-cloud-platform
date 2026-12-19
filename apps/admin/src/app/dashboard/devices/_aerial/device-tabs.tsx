"use client";

import { useState } from "react";

import dynamic from "next/dynamic";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { useStation } from "../../_components/scope";
import { DeviceRegister } from "../device-register";

const Aerial = dynamic(() => import("./workbench"), {
  loading: () => <p role="status">正在加载航巡演练…</p>,
});

export function DeviceTabs() {
  const { station, role, username, actorId, mayLeave } = useStation();
  const [view, setView] = useState("devices");
  return (
    <Tabs value={view} onValueChange={(next) => mayLeave() && setView(next)} className="gap-4">
      <TabsList aria-label="设备台账模块">
        <TabsTrigger value="devices">设备台账</TabsTrigger>
        <TabsTrigger value="aerial">航巡演练</TabsTrigger>
      </TabsList>
      <TabsContent value="devices" className="min-w-0">
        <DeviceRegister />
      </TabsContent>
      <TabsContent value="aerial" className="min-w-0">
        {view === "aerial" && <Aerial key={JSON.stringify([station.id, role, username, actorId])} />}
      </TabsContent>
    </Tabs>
  );
}
