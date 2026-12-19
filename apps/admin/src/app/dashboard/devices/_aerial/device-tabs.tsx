"use client";

import { useState } from "react";

import dynamic from "next/dynamic";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { useStation } from "../../_components/scope";
import { DeviceRegister } from "../device-register";

const Aerial = dynamic(() => import("./workbench"), {
  loading: () => <p role="status">正在加载航巡演练…</p>,
});

const Imagery = dynamic(() => import("../_imagery/imagery").then((module) => module.Imagery), {
  loading: () => <p role="status">正在加载影像判读…</p>,
});

const SurveyReport = dynamic(() => import("../_survey-report/survey-report").then((module) => module.SurveyReport), {
  loading: () => <p role="status">正在加载航巡报告…</p>,
});

export function DeviceTabs() {
  const { station, role, username, actorId, mayLeave } = useStation();
  const [view, setView] = useState("devices");
  return (
    <Tabs className="min-w-0 gap-4" value={view} onValueChange={(next) => mayLeave() && setView(next)}>
      <TabsList aria-label="设备台账模块" className="h-auto max-w-full flex-wrap">
        <TabsTrigger value="devices">设备台账</TabsTrigger>
        <TabsTrigger value="aerial">航巡演练</TabsTrigger>
        <TabsTrigger value="imagery">影像判读</TabsTrigger>
        <TabsTrigger value="report">航巡报告</TabsTrigger>
      </TabsList>
      <TabsContent value="devices" className="min-w-0">
        <DeviceRegister />
      </TabsContent>
      <TabsContent value="aerial" className="min-w-0">
        {view === "aerial" && <Aerial key={JSON.stringify([station.id, role, username, actorId])} />}
      </TabsContent>
      <TabsContent value="imagery" className="min-w-0">
        {view === "imagery" && <Imagery />}
      </TabsContent>
      <TabsContent value="report" className="min-w-0">
        {view === "report" && <SurveyReport />}
      </TabsContent>
    </Tabs>
  );
}
