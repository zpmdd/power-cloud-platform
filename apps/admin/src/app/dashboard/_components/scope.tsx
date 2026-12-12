"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";

import { toast } from "sonner";
import { useStore } from "zustand";

import { useSidebar } from "@/components/ui/sidebar";
import { useResource } from "@/hooks/use-resource";
import { type Account, checkExpiry, identityState, localIdentity } from "@/lib/api";
import { type Role, roles, type Station } from "@/lib/power";

import { Login } from "./login";
import { Empty, Pending } from "./state";
import { useWorkspace } from "./workspace/workspace";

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
  username?: string;
  actorId?: string;
  update: (patch: Partial<Selection>) => void;
  changeNotice?: string;
  preventChange: (notice: string) => () => void;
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

/** 表单有未保存输入时保护当前站点和演示角色。退出登录及账号到期不受影响。 */
export function useScopeChangeNotice(notice?: string) {
  const { preventChange } = useScope();
  useLayoutEffect(() => {
    if (notice) return preventChange(notice);
  }, [notice, preventChange]);
}

export function ScopeProvider({ children }: { children: ReactNode }) {
  if (!localIdentity) return <DashboardScope>{children}</DashboardScope>;
  return <AccountScope>{children}</AccountScope>;
}

function AccountScope({ children }: { children: ReactNode }) {
  const { account, notice } = useStore(identityState);
  const { setOpenMobile } = useSidebar();
  const { setSearchOpen } = useWorkspace();
  useEffect(() => {
    if (!account) {
      setOpenMobile(false);
      setSearchOpen(false);
      toast.dismiss();
      return;
    }
    const timeout = window.setTimeout(checkExpiry, account.expiresAt - Date.now());
    window.addEventListener("pageshow", checkExpiry);
    document.addEventListener("visibilitychange", checkExpiry);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pageshow", checkExpiry);
      document.removeEventListener("visibilitychange", checkExpiry);
    };
  }, [account, setOpenMobile, setSearchOpen]);
  if (!account) return <Login notice={notice} />;
  return (
    <DashboardScope key={account.username} account={account}>
      {children}
    </DashboardScope>
  );
}

function DashboardScope({ account, children }: { account?: Account; children: ReactNode }) {
  const [selected, setSelected] = useState<Selection | null>(null);
  const [guards, setGuards] = useState<{ notice: string }[]>([]);
  const changeNotice = guards.at(-1)?.notice;
  const preventChange = useCallback((notice: string) => {
    const guard = { notice };
    setGuards((current) => [...current, guard]);
    return () => setGuards((current) => current.filter((item) => item !== guard));
  }, []);
  const selection = selected ?? { ...defaults, role: account?.role ?? defaults.role };
  const { data, error, reload } = useResource<Station[]>(selection.role, selected ? "/stations" : null);
  // 仅切换月份或工单时，授权列表没有变化，无需让统计页重读各站档案。
  const stations = useMemo(
    () => (account ? data?.filter((site) => account.stations.includes(site.id)) : data),
    [account, data],
  );
  const station = stations?.find((site) => site.id === selection.stationId) ?? stations?.[0];

  const taskId = selection.stationId === station?.id ? selection.taskId : "";

  useEffect(() => {
    if (!account) {
      setSelected(readSelection());
      return;
    }
    setSelected({ ...defaults, role: account.role });
  }, [account]);
  useEffect(() => {
    if (account || !selected || !station) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ ...selected, stationId: station.id, taskId }));
    } catch {
      // Keep the current tab usable even if persistence is disabled.
    }
  }, [account, selected, station, taskId]);

  function update(patch: Partial<Selection>) {
    const stationId = patch.stationId ?? station?.id ?? "";
    if (account && stationId && !account.stations.includes(stationId)) return;
    const role = account?.role ?? patch.role ?? selection.role;
    if (changeNotice && (stationId !== station?.id || role !== selection.role)) {
      toast.warning(changeNotice);
      return;
    }
    setSelected({
      ...selection,
      stationId,
      taskId: stationId === station?.id ? taskId : "",
      ...patch,
      role,
    });
  }

  return (
    <ScopeContext.Provider
      value={{
        ...selection,
        username: account?.username,
        actorId: account?.actorId,
        taskId,
        update,
        changeNotice,
        preventChange,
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
