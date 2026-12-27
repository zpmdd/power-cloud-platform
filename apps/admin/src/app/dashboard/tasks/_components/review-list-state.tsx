import { createContext, type ReactNode, useCallback, useContext, useLayoutEffect, useState } from "react";

import { businessHref } from "../../_components/workspace/business";
import { pathOf } from "../../_components/workspace/navigation";
import { useWorkspace } from "../../_components/workspace/workspace";

const defaults = { year: "all", status: "all", workPlan: "all", query: "", from: "", to: "" };
const first = { page: 1, size: 10 };

function useListFilters(year: string) {
  const [values, set] = useState({ ...defaults, year });
  const change = (field: keyof typeof defaults) => (value: string) =>
    set((previous) => ({ ...previous, [field]: value }));
  return {
    ...values,
    setYear: change("year"),
    setStatus: change("status"),
    setWorkPlan: change("workPlan"),
    setQuery: change("query"),
    setFrom: change("from"),
    setTo: change("to"),
    clear: useCallback(() => set({ ...defaults, year }), [year]),
  };
}

const Review = createContext<{
  filters: ReturnType<typeof useListFilters>;
  position: typeof first;
  move: (value: typeof first) => void;
} | null>(null);

// 跟随本站的工作台页签。只记条件和页码，不保存行数据、勾选或审核内容。
export function ReviewListProvider({ children }: { children: ReactNode }) {
  const { tabs, path } = useWorkspace();
  const route = businessHref("inspection-review");
  const open = path === route || tabs.some((tab) => pathOf(tab) === route);
  const filters = useListFilters("all");
  const [position, move] = useState(first);
  useLayoutEffect(() => {
    if (!open) {
      filters.clear();
      move(first);
    }
  }, [open, filters.clear]);
  return <Review.Provider value={{ filters, position, move }}>{children}</Review.Provider>;
}

export function useTaskFilters(review: boolean, year: string) {
  const local = useListFilters(year);
  const current = useContext(Review);
  return review && current ? current.filters : local;
}

export function useReviewPosition(review: boolean) {
  const current = useContext(Review);
  return review && current ? current : undefined;
}
