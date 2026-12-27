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
import { authorizedStations, type StationLocation, stationLocation, validNode } from "@/lib/station-options";

import { ReviewListProvider } from "../tasks/_components/review-list-state";
import { useBeforeUnload } from "./discard-changes";
import { Login } from "./login";
import { Empty, Pending } from "./state";
import { useWorkspace } from "./workspace/workspace";

const storageKey = "power-cloud.scope.v1";
type Selection = StationLocation & { role: Role; month: string };
type GuardOptions = { month?: boolean; navigation?: boolean };
type ChangeGuard = GuardOptions & { notice: string };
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
  hiddenPages?: string[];
  update: (patch: Partial<Selection>) => void;
  changeNotice?: string;
  preventChange: (guard: ChangeGuard) => () => void;
  mayLeave: () => boolean;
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
export function useScopeChangeNotice(notice?: string, { month, navigation }: GuardOptions = {}) {
  const { preventChange } = useScope();
  useLayoutEffect(() => {
    if (notice) return preventChange({ notice, month, navigation });
  }, [notice, month, navigation, preventChange]);
}

function useNavigationGuard(notice?: string) {
  useBeforeUnload(Boolean(notice));
  const mayLeave = useCallback(() => {
    if (!notice) return true;
    toast.warning(notice, { id: "pending-work" });
    return false;
  }, [notice]);
  useLayoutEffect(() => {
    if (!notice) return;
    // 普通站内链接由 Next 接管，不触发整页卸载。另开标签、下载、页内锚点不离开表单。
    function isDifferentPage(href: string) {
      const url = new URL(href, window.location.href);
      return (
        url.origin === window.location.origin &&
        (url.pathname !== window.location.pathname || url.search !== window.location.search)
      );
    }
    function followLink(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.hasAttribute("download") ||
        (link.target && link.target !== "_self")
      )
        return;
      if (isDifferentPage(link.href) && !mayLeave()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    function traverse(event: NavigateEvent) {
      if (
        event.navigationType === "traverse" &&
        event.cancelable &&
        event.destination.url &&
        isDifferentPage(event.destination.url) &&
        !mayLeave()
      )
        event.preventDefault();
    }
    document.addEventListener("click", followLink, true);
    window.navigation?.addEventListener("navigate", traverse);
    return () => {
      document.removeEventListener("click", followLink, true);
      window.navigation?.removeEventListener("navigate", traverse);
    };
  }, [mayLeave, notice]);
  return mayLeave;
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
  const [guards, setGuards] = useState<ChangeGuard[]>([]);
  const changeNotice = guards.at(-1)?.notice;
  const mayLeave = useNavigationGuard(guards.findLast((guard) => guard.navigation)?.notice);
  const preventChange = useCallback((guard: ChangeGuard) => {
    setGuards((current) => [...current, guard]);
    return () => setGuards((current) => current.filter((item) => item !== guard));
  }, []);
  const selection = selected ?? { ...defaults, role: account?.role ?? defaults.role };
  const { data, error, reload } = useResource<unknown>(selection.role, selected ? "/stations" : null);
  // 仅切换月份或工单时，授权列表没有变化，无需让统计页重读各站档案。
  const stations = useMemo(
    () => (data === undefined ? undefined : authorizedStations(data, account?.stations)),
    [account, data],
  );
  const { station, stationId: activeId, taskId, recordDefectId } = stationLocation(stations, selection);

  useEffect(() => {
    if (!account) {
      setSelected(readSelection());
      return;
    }
    setSelected({ ...defaults, role: account.role });
  }, [account]);
  useEffect(() => {
    // 只有有效授权清单（包括空清单）能更新当前站。暂时读不到清单时保留重试前的选择。
    if (!selected || !stations) return;
    if (selected.stationId !== activeId || selected.taskId !== taskId || selected.recordDefectId !== recordDefectId) {
      setSelected((previous) =>
        previous === selected ? { ...selected, stationId: activeId, taskId, recordDefectId } : previous,
      );
    }
    if (account) return;
    try {
      // 从站内记录进入缺陷页的定位仅在当前工作台有效。
      const { role, month } = selected;
      sessionStorage.setItem(storageKey, JSON.stringify({ role, month, stationId: activeId, taskId }));
    } catch {
      // Keep the current tab usable even if persistence is disabled.
    }
  }, [account, selected, stations, activeId, taskId, recordDefectId]);

  function update(patch: Partial<Selection>) {
    const stationId = patch.stationId ?? station?.id ?? "";
    if (account && stationId && !account.stations.includes(stationId)) return;
    const role = account?.role ?? patch.role ?? selection.role;
    if (changeNotice && (stationId !== station?.id || role !== selection.role)) {
      toast.warning(changeNotice);
      return;
    }
    if (patch.month && patch.month !== selection.month) {
      const blocked = guards.findLast((guard) => guard.month);
      if (blocked) {
        toast.warning(blocked.notice);
        return;
      }
    }
    setSelected({
      ...selection,
      stationId,
      taskId: stationId === station?.id ? taskId : "",
      recordDefectId: stationId === activeId && role === selection.role ? recordDefectId : undefined,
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
        hiddenPages: account?.hiddenPages,
        taskId,
        recordDefectId,
        update,
        changeNotice,
        preventChange,
        mayLeave,
        station,
        stations: stations ?? [],
        empty: stations?.length === 0,
        error: stations === null ? "授权站点清单不完整，请重新读取。" : error,
        reload,
        stationId: activeId,
      }}
    >
      {children}
    </ScopeContext.Provider>
  );
}

export function StationContent({ children }: { children: ReactNode }) {
  const { station, role, error, reload, empty } = useScope();
  const { navigating } = useWorkspace();
  if (empty) return <Empty>当前角色暂无授权站点</Empty>;
  if (!station) {
    return <Pending error={error} reload={reload} />;
  }
  if (!validNode(station)) return <Pending error="当前站点编号或名称不完整，请重试或切换站点。" reload={reload} />;
  return (
    <>
      {navigating && (
        <div role="status" className="pointer-events-none sticky top-24 z-30 flex h-0 justify-center">
          <span className="bg-background h-fit rounded-md border px-3 py-1.5 text-sm shadow-sm">正在切换页面…</span>
        </div>
      )}
      <div key={role + station.id} className="@container min-w-0 inert:opacity-60" inert={navigating}>
        <ReviewListProvider>{children}</ReviewListProvider>
      </div>
    </>
  );
}
