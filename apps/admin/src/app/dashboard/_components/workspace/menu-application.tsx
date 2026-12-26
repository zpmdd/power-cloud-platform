"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useSearchParams } from "next/navigation";

import { toast } from "sonner";

import { ApiError, errorMessage, jsonRequest, localIdentity, stationPath } from "@/lib/api";

import { type MenuLayout, sameLayout } from "../../organization/menu-navigation";
import { useScope } from "../scope";
import {
  accountGroups,
  MenuMismatch,
  menuMarker,
  menuScope,
  menuSelection,
  type PendingOrganizationTab,
  pendingOrganizationTab,
  type SearchTabSection,
  type SearchTarget,
  type Selections,
  searchDestination,
  verifyMenu,
  visibleWorkspace,
  workspaceGroups,
} from "./menu-apply";
import {
  dashboardGroups,
  defaultGroups,
  homeGroup,
  type Page,
  type PageGroup,
  pageFor,
  workspaceDefaults,
  workspacePages,
} from "./navigation";
import { useWorkspace } from "./workspace";

type Status = {
  key: string;
  checking?: boolean;
  stored?: boolean;
  layout?: MenuLayout;
  error?: string;
};

type Application = {
  status?: Status;
  key?: string;
  groups: PageGroup[];
  available: Page[];
  selections: Selections;
  select: (path: string, href: string) => void;
  prepareSearch: (target?: SearchTarget) => void;
  takeSearch: (href: string) => SearchTarget | undefined;
  check: (expected?: MenuLayout) => void;
  restore: () => void;
};

const ApplicationContext = createContext<Application | null>(null);

export function useMenuApplication() {
  return useContext(ApplicationContext);
}

export function MenuApplicationProvider({ children }: { children: ReactNode }) {
  const { station, role, actorId, hiddenPages } = useScope();
  const stationId = station?.id;
  const key = stationId && menuScope(stationId, role, localIdentity, actorId);
  const [state, setState] = useState<Status | undefined>(undefined);
  const [selections, setSelections] = useState<Selections>({});
  const pending = useRef<AbortController | null>(null);
  const search = useRef<(SearchTarget & { scope: string }) | undefined>(undefined);
  const status = state?.key === key ? state : undefined;

  useLayoutEffect(() => {
    // 后退或前进可再次带回临时地址，但不能重放尚未执行的搜索。
    const cancel = () => {
      search.current = undefined;
    };
    window.addEventListener("popstate", cancel);
    return () => window.removeEventListener("popstate", cancel);
  }, []);

  const check = useCallback(
    async (expected?: MenuLayout) => {
      if (!key || !stationId) return;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      const { signal } = controller;
      let stored: string | null = null;
      try {
        stored = localStorage.getItem(key);
        if (!expected && stored === null) {
          setState({ key });
          return;
        }
        const marker = expected ? menuMarker(key, expected) : stored;
        if (!marker || (expected && expected.stationId !== stationId)) {
          setState({ key, stored: stored !== null, error: "请重读本站已保存的菜单方案后再应用。" });
          return;
        }
        setState((previous) => ({
          key,
          checking: true,
          stored: stored !== null,
          layout:
            previous?.key === key && previous.layout && menuMarker(key, previous.layout) === marker
              ? previous.layout
              : undefined,
        }));
        const layout = await verifyMenu(stationId, key, marker, (resource) =>
          jsonRequest<unknown>(role, stationPath(stationId, resource), signal),
        );
        if (signal.aborted) return;
        if (expected && !sameLayout(layout.nodes, expected.nodes))
          throw new MenuMismatch("菜单内容已变更，请重读菜单方案后再应用。");
        if (localStorage.getItem(key) !== stored) throw new MenuMismatch("其他窗口已调整本机导航，请重新核对。");
        if (expected) localStorage.setItem(key, marker);
        setState({ key, layout, stored: true });
        if (expected)
          toast.success(`本机已应用菜单 V${layout.version}`, { description: "仅当前站点和身份，侧栏可恢复默认导航。" });
      } catch (error) {
        if (signal.aborted) return;
        let message = errorMessage(error);
        if (error instanceof DOMException && ["SecurityError", "QuotaExceededError"].includes(error.name))
          message = "浏览器无法保存本机导航设置，请检查存储权限与可用空间。";
        else if (error instanceof MenuMismatch) message = error.message;
        else if (error instanceof ApiError && error.status === 404) message = "当前服务不支持菜单方案。";
        setState({ key, stored: stored !== null, error: message });
        if (expected || stored) toast.warning("本机使用默认导航", { id: "menu-check", description: message });
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    },
    [key, role, stationId],
  );

  useLayoutEffect(() => {
    search.current = undefined;
    setSelections({});
    if (!key) {
      setState(undefined);
      return;
    }
    void check();
    const refresh = () => {
      if (!pending.current) void check();
    };
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) void check();
    };
    window.addEventListener("storage", changed);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      pending.current?.abort();
      window.removeEventListener("storage", changed);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [key, check]);

  function restore() {
    if (!key) return;
    search.current = undefined;
    pending.current?.abort();
    pending.current = null;
    try {
      localStorage.removeItem(key);
      setState({ key });
      setSelections({});
      toast.success("本站当前身份已恢复默认导航");
    } catch {
      setState({ key, stored: true, error: "已临时恢复默认导航。本机设置未清除，请允许浏览器存储后重试。" });
      toast.warning("本机设置未清除，重新打开时请核对导航。");
    }
  }

  const layout = status?.layout;
  const loading = (!!key && !status) || (!!status?.stored && !!status.checking && !layout);
  const groups = useMemo(() => {
    if (loading) return [homeGroup];
    const base = layout
      ? workspaceGroups(layout).map((group) => ({ ...group, id: `${key}.${group.id}` }))
      : defaultGroups;
    const filtered = accountGroups(base, hiddenPages);
    return filtered === defaultGroups ? workspaceDefaults : dashboardGroups(filtered, !!layout);
  }, [layout, loading, key, hiddenPages]);
  const available = useMemo(
    () => (groups === workspaceDefaults ? workspacePages : groups.flatMap((group) => group.items)),
    [groups],
  );
  const select = (path: string, href: string) => setSelections((previous) => ({ ...previous, [path]: href }));
  // 旧服务无稳定身份时只在当前登录实例内按站点和岗位核对，不保存本机方案。
  const searchScope = () => (layout && key && menuMarker(key, layout)) ?? key ?? JSON.stringify([stationId, role]);
  function prepareSearch(target?: SearchTarget) {
    search.current = target ? { ...target, scope: searchScope() } : undefined;
  }
  function takeSearch(href: string) {
    const target = search.current;
    search.current = undefined;
    return target && searchDestination(target, href, searchScope(), available);
  }
  return (
    <ApplicationContext.Provider
      value={{ key, status, groups, available, selections, select, check, restore, prepareSearch, takeSearch }}
    >
      {children}
    </ApplicationContext.Provider>
  );
}

export function useMenuWorkspace() {
  const ws = useWorkspace();
  const menu = useMenuApplication();
  const available = menu?.available ?? workspacePages;
  const selections = menu?.selections;
  const view = useMemo(() => visibleWorkspace(ws, available, selections ?? {}), [ws, available, selections]);
  return {
    ...ws,
    ...view,
    available,
    prepareSearch: menu?.prepareSearch,
    groups: menu?.groups ?? workspaceDefaults,
    closeTabs: (paths: string[]) => ws.closeTabs(paths, view.tabs),
  };
}

// 多个入口共用一页时只消费一次注册过的目标，保留原页面的表单和离开保护。
export function MenuDestination({
  section,
  current,
  onSelect,
}: {
  section: "organization" | "production" | "reports" | "devices" | SearchTabSection;
  current?: string;
  onSelect: (entry: string) => void;
}) {
  const search = useSearchParams();
  const menu = useMenuApplication();
  const pending = useRef<PendingOrganizationTab | undefined>(undefined);
  useEffect(() => {
    const last = pending.current;
    pending.current = undefined;
    if (!menu || (!menu.status && (menu.key || section === "organization"))) return;
    const url = new URL(window.location.href);
    if (url.pathname !== `/dashboard/${section}`) return;
    // 记录链接（包括缺项、错站）由 RecordLink 一次处理，避免两个分栏同时接管。
    if (section === "production" && (search.has("taskId") || search.has("station"))) {
      menu.prepareSearch();
      return;
    }
    if (url.searchParams.toString() !== search.toString()) return;
    if (!search.has("menu")) {
      if (!menu.status) return;
      const { key, layout, checking } = menu.status;
      if (!layout || !current) return;
      const recent =
        section === "organization" && (checking || last)
          ? pendingOrganizationTab(menuMarker(key, layout), current, menu.available, last)
          : undefined;
      if (checking) {
        pending.current = recent;
        return;
      }
      const previous = menu.selections[url.pathname];
      const target = menuSelection(url.pathname, current, menu.available, recent?.href ?? previous);
      if (target && previous !== target) menu.select(url.pathname, target);
      return;
    }
    if (menu.status?.checking) return;
    const href = url.pathname + url.search;
    const entry = search.get("menu");
    url.searchParams.delete("menu");
    window.history.replaceState(null, "", url);
    if (section !== "organization") {
      const target = menu.takeSearch(href);
      if (target) {
        if (section === "production" && menu.status?.layout) menu.select(url.pathname, target.url);
        onSelect(target.entry);
        return;
      }
      if (section !== "production") return;
    }
    if (!entry || !menu.status?.layout || !pageFor(href, menu.available)) return;
    menu.select(url.pathname, href);
    onSelect(entry);
  }, [menu, search, section, current, onSelect]);
  return null;
}
