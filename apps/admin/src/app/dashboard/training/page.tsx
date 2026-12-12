"use client";

import { useState } from "react";

import { Tabs } from "@/components/ui/tabs";

import { useStation } from "../_components/scope";
import { Certificates } from "./certificates";
import { Records } from "./records";

export default function Page() {
  const { station, month, role, mayLeave } = useStation();
  const [view, setView] = useState("records");
  const scope = station.id + role;
  return (
    <Tabs value={view} onValueChange={(next) => mayLeave() && setView(next)} className="min-w-0 gap-4">
      {view === "records" ? (
        <Records key={scope + month} />
      ) : (
        <Certificates key={scope} statistics={view === "statistics"} />
      )}
    </Tabs>
  );
}
