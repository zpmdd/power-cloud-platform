"use client";

import { useState } from "react";

import { Tabs } from "@/components/ui/tabs";

import { useStation } from "../_components/scope";
import { useBusinessView } from "../_components/workspace/business-view";
import { useSafetyTabs } from "../_components/workspace/safety-tabs";
import styles from "../safety/management.module.css";
import { Certificates } from "./certificates";
import { Records } from "./records";
import { TrainingSections } from "./shared";

export default function Page() {
  const { station, month, role } = useStation();
  const entry = useBusinessView();
  const initial = entry === "certificates" ? "certificates" : "records";
  const [view, setView] = useState(entry === "certificate-statistics" ? "statistics" : initial);
  const tabs = useSafetyTabs("training", view, setView);
  const scope = station.id + role;
  if (tabs.pending) return tabs.pending;
  return (
    <Tabs
      data-training=""
      {...tabs.interactions}
      value={view}
      onValueChange={tabs.onValueChange}
      className={`${styles.page} gap-4 [&_form[id]>div>[data-field]]:grid-rows-[1fr_auto] [&_form[id]>div>[data-field]]:self-stretch`}
    >
      {tabs.destination}
      <TrainingSections>
        {view === "records" ? (
          <Records key={scope + month} />
        ) : (
          <Certificates key={scope} statistics={view === "statistics"} />
        )}
      </TrainingSections>
    </Tabs>
  );
}
