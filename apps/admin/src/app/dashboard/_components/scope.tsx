"use client";

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { useResource } from "@/hooks/use-resource";
import { type Role, roles, type Station } from "@/lib/power";

import { Empty, Pending } from "./state";

const storageKey = "power-cloud.scope.v1";
type Selection = { role: Role; stationId: string; month: string; taskId: string };
const defaults: Selection = { role: "operator", stationId: "", month: "2026-11", taskId: "" };

function readSelection(): Selection {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (
      value &&
      typeof value.role === "string" &&
      Object.hasOwn(roles, value.role) &&
      typeof value.month === "string" &&
      typeof value.stationId === "string" &&
      typeof value.taskId === "string" &&
      /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(value.month)
    ) {
      return { role: value.role, stationId: value.stationId, month: value.month, taskId: value.taskId };
    }
  } catch {
    // Storage is optional for a running dashboard.
  }
  return defaults;
}

type Scope = Selection & {
  update: (patch: Partial<Selection>) => void;
  station?: Station;
  stations: Station[];
  empty: boolean;
  error?: string;
  reload: () => void;
};
const ScopeContext = createContext<Scope | null>(null);

export function useScope() {
  const scope = useContext(ScopeContext);
  if (!scope) throw new Error("缺少站点上下文");
  return scope;
}

export function useStation() {
  const scope = useScope();
  if (!scope.station) throw new Error("尚未选择站点");
  return { ...scope, station: scope.station };
}

export function ScopeProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<Selection | null>(null);
  const selection = selected ?? defaults;
  const { data: stations, error, reload } = useResource<Station[]>(selection.role, selected ? "/stations" : null);
  const station = stations?.find((site) => site.id === selection.stationId) ?? stations?.[0];

  const taskId = selection.stationId === station?.id ? selection.taskId : "";

  useEffect(() => setSelected(readSelection()), []);
  useEffect(() => {
    if (!selected || !station) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ ...selected, stationId: station.id, taskId }));
    } catch {
      // Keep the current tab usable even if persistence is disabled.
    }
  }, [selected, station, taskId]);

  function update(patch: Partial<Selection>) {
    const stationId = patch.stationId ?? station?.id ?? "";
    setSelected({ ...selection, stationId, taskId: stationId === station?.id ? taskId : "", ...patch });
  }

  return (
    <ScopeContext.Provider
      value={{
        ...selection,
        taskId,
        update,
        station,
        stations: stations ?? [],
        empty: stations?.length === 0,
        error,
        reload,
        stationId: station?.id ?? "",
      }}
    >
      {children}
    </ScopeContext.Provider>
  );
}

export function StationContent({ children }: { children: ReactNode }) {
  const { station, role, error, reload, empty } = useScope();
  if (empty) return <Empty>当前角色暂无授权站点</Empty>;
  if (!station) {
    return <Pending error={error} reload={reload} />;
  }
  return (
    <div key={role + station.id} className="@container min-w-0">
      {children}
    </div>
  );
}
