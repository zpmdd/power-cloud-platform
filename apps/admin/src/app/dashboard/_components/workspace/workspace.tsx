"use client";

import {
  type ComponentProps,
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { useStore } from "zustand";

import { identityState, localIdentity } from "@/lib/api";

import { homeHref } from "./business";
import { distinctTabs, initialWorkspace, pathOf, readWorkspace, visit, type WorkspaceState } from "./navigation";

type Workspace = WorkspaceState & {
  path: string;
  detailSlot: HTMLDivElement | null;
  setDetailSlot: Dispatch<SetStateAction<HTMLDivElement | null>>;
  returnToList: RefObject<(() => void) | null>;
  navigating: boolean;
  openPage: (href: string, event?: { preventDefault(): void }) => void;
  togglePin: (path: string) => void;
  closeTabs: (paths: string[], visible?: string[]) => string | undefined;
  toggleGroup: (id: string) => void;
  searchOpen: boolean;
  setSearchOpen: Dispatch<SetStateAction<boolean>>;
};

const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspacePath() {
  return useContext(WorkspaceContext)?.path;
}

export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("缺少工作台上下文");
  return value;
}

type WorkspaceLinkProps = ComponentProps<"a"> & { href: string; prefetch?: boolean; onNavigate?: () => void };

// 只有 Next 接管本站跳转时才定位记录和保护旧表单，保留另开标签及下载行为。
export function WorkspaceLink({ href, onNavigate, ...props }: WorkspaceLinkProps) {
  const { openPage } = useWorkspace();
  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        onNavigate?.();
        openPage(href, event);
      }}
    />
  );
}

function toggle(list: string[], value: string) {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [value, ...list];
}

const storageKey = "power-cloud.workspace.v1";

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const account = useStore(identityState, (state) => state.account);
  return <WorkspaceSession key={account ? "signed-in" : "guest"}>{children}</WorkspaceSession>;
}

function WorkspaceSession({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [detailSlot, setDetailSlot] = useState<HTMLDivElement | null>(null);
  const returnToList = useRef<(() => void) | null>(null);
  const [navigating, startTransition] = useTransition();
  useLayoutEffect(() => {
    // 关闭当前标签后可能中途重选原页。等跳转结束再登记，路径不变时也能恢复标签。
    if (navigating) return;
    setState((previous) => visit(previous ?? (localIdentity ? initialWorkspace : readWorkspace(storageKey)), path));
  }, [path, navigating]);

  useEffect(() => {
    if (!state || localIdentity) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // In private browsing the current session remains usable without persistence.
    }
  }, [state]);

  const ws = state ?? visit(initialWorkspace, path);

  // 新页面就绪前，旧正文仍挂载。只在跨页时阻止新编辑，保留同页的定位与改选。
  function openPage(href: string, event?: { preventDefault(): void }) {
    if (href === path && returnToList.current) {
      event?.preventDefault();
      returnToList.current();
      return;
    }
    if (pathOf(href) === path) {
      if (!event) router.push(href);
      return;
    }
    event?.preventDefault();
    startTransition(() => router.push(href));
  }

  function closeTabs(paths: string[], visible = ws.tabs) {
    const remove = ws.tabs.filter((tab) => paths.includes(pathOf(tab)) && !ws.pinned.includes(pathOf(tab)));
    const tabs = ws.tabs.filter((tab) => !remove.includes(tab));
    const remaining = visible.filter((tab) => tabs.includes(pathOf(tab)));
    if (!remaining.length || !remove.length) return;
    const index = visible.findIndex((tab) => pathOf(tab) === path);
    const next =
      remaining.find((tab) => pathOf(tab) === path) ?? remaining[Math.max(0, Math.min(index, remaining.length - 1))];
    const recent = ws.recent.filter((tab) => remove.includes(tab));
    const closed = distinctTabs([...recent, ...remove.reverse(), ...ws.closed]);
    setState({ ...ws, tabs, closed });
    if (remove.some((tab) => pathOf(tab) === path)) startTransition(() => router.replace(next));
    return pathOf(next);
  }

  function togglePin(url: string) {
    if (url === homeHref) return;
    const pinned = toggle(ws.pinned, url);
    const tabs = ws.tabs
      .slice()
      .sort((a, b) => Number(pinned.includes(pathOf(b))) - Number(pinned.includes(pathOf(a))));
    setState({ ...ws, pinned, tabs });
  }

  return (
    <WorkspaceContext.Provider
      value={{
        ...ws,
        detailSlot,
        setDetailSlot,
        returnToList,
        path,
        navigating,
        openPage,
        closeTabs,
        togglePin,
        toggleGroup: (id) => setState({ ...ws, folded: toggle(ws.folded, id) }),
        searchOpen,
        setSearchOpen,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}
