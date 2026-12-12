"use client";

import { useState } from "react";

import { ClipboardList, ListChecks } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Catalog } from "./catalog";
import type { HistoryLink } from "./history";
import { Monthly } from "./monthly";

export default function Page() {
  const { station, role } = useStation();
  const [tab, setTab] = useState("monthly");
  const [initial, setInitial] = useState<HistoryLink>();
  const [revision, setRevision] = useState(0);
  const scope = [station.id, role, revision].join("-");
  return (
    <div className="space-y-5">
      <PageHeading
        title="检查项与月度填报"
        detail={
          <>
            {station.name} · 自定义月度检查，独立于安全生产检查与隐患治理{role !== "operator" && " · 只读"}
          </>
        }
        reload={() => setRevision((value) => value + 1)}
      >
        {tab === "monthly" && <MonthSelect />}
      </PageHeading>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          setInitial(undefined);
          setTab(next);
        }}
        className="gap-4"
      >
        <TabsList aria-label="检查管理">
          <TabsTrigger value="monthly">
            <ClipboardList />
            月度检查填报
          </TabsTrigger>
          <TabsTrigger value="catalog">
            <ListChecks />
            其他检查项维护
          </TabsTrigger>
        </TabsList>
        <TabsContent value="monthly">
          <Monthly key={scope} initial={initial} manage={() => setTab("catalog")} />
        </TabsContent>
        <TabsContent value="catalog">
          <Catalog
            key={scope}
            onHistory={(link) => {
              setInitial(link);
              setTab("monthly");
            }}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
