"use client";

import { useState } from "react";

import { ClipboardList, ListChecks } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import styles from "../safety/management.module.css";
import { Catalog } from "./catalog";
import type { HistoryLink } from "./history";
import { Monthly } from "./monthly";

export default function Page() {
  const { station, role, username, actorId } = useStation();
  return <Checklists key={JSON.stringify([station.id, role, username, actorId])} />;
}

function Checklists() {
  const { station, role, mayLeave } = useStation();
  const entry = useBusinessView();
  const [tab, setTab] = useState(entry === "check-items" ? "catalog" : "monthly");
  const [initial, setInitial] = useState<HistoryLink>();
  const [revision, setRevision] = useState(0);
  const scope = [station.id, role, revision].join("-");
  const tabs = useSafetyTabs("checklists", tab, selectTab);

  function selectTab(next: string, link?: HistoryLink) {
    setInitial(link);
    setTab(next);
  }

  if (tabs.pending) return tabs.pending;
  return (
    <div {...tabs.interactions} className={`${styles.page} space-y-4`}>
      {tabs.destination}
      <PageHeading
        title="检查项与月度填报"
        detail={role === "manager" || (role === "reviewer" && tab === "catalog") ? "只读" : null}
        reload={() => {
          if (mayLeave()) setRevision((value) => value + 1);
        }}
      >
        {tab === "monthly" && (
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-sm">填报月</span>
            <MonthSelect />
          </div>
        )}
      </PageHeading>
      <Tabs value={tab} onValueChange={tabs.onValueChange} className="gap-4">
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
          <Monthly scope={scope} listFirst={!!entry} initial={initial} manage={() => tabs.onValueChange("catalog")} />
        </TabsContent>
        <TabsContent value="catalog">
          <Catalog scope={scope} onHistory={(link) => mayLeave() && selectTab("monthly", link)} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
