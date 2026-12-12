"use client";

import { useState } from "react";

import { ClipboardList, ListChecks } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Catalog } from "./catalog";
import { Monthly } from "./monthly";

export default function Page() {
  const { station, role } = useStation();
  const [tab, setTab] = useState("monthly");
  const [revision, setRevision] = useState(0);
  const scope = [station.id, role, revision].join("-");
  return (
    <div className="space-y-5">
      <PageHeading
        title="检查项与月度填报"
        detail={
          <>
            {station.name} · 自定义检查{role !== "operator" && " · 只读"}
          </>
        }
        reload={() => setRevision((value) => value + 1)}
      >
        {tab === "monthly" && <MonthSelect />}
      </PageHeading>
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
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
          <Monthly key={scope} manage={() => setTab("catalog")} />
        </TabsContent>
        <TabsContent value="catalog">
          <Catalog key={scope} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
