import { useEffect, useMemo, useState } from "react";

import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import {
  type Category,
  type Defect,
  type ManagedCategory,
  type RemovedCategory,
  type Stats,
  type Status,
  statuses,
  validCategoryRows,
} from "./defects";

type Report = {
  stationId: string;
  items: Defect[];
  stats: Stats;
  categories: ManagedCategory[];
  removedCategories?: RemovedCategory[];
  snapshot: string;
  supportsDescriptionFilter?: boolean;
  correctableIds?: string[];
  withdrawableIds?: string[];
};

type LegacyReport = Omit<Report, "snapshot" | "categories"> & { snapshot: null; categories: Category[] };

// 仅用于原单查询和统计查名。维护和报缺各自只读现行目录与可用候选。
export function recordCategories(report: Pick<LegacyReport, "categories" | "removedCategories">) {
  return report.removedCategories ? [...report.categories, ...report.removedCategories] : report.categories;
}

function missingRoute(error: unknown, message = "资源不存在") {
  return error instanceof ApiError && error.status === 404 && error.message === message;
}

export function managedCatalog(categories: Category[]): categories is ManagedCategory[] {
  return categories.every(
    (category) =>
      !("action" in category && category.action === "remove") &&
      "enabled" in category &&
      typeof category.enabled === "boolean" &&
      "version" in category &&
      Number.isSafeInteger(category.version),
  );
}

function validRemovedCategories(current: Category[], removed?: RemovedCategory[]) {
  if (removed === undefined) return true;
  const ids = new Set(current.map((item) => item.id));
  return (
    validCategoryRows(removed, false) &&
    removed.every(
      (row) =>
        row.action === "remove" &&
        row.enabled === false &&
        !ids.has(row.id) &&
        typeof row.reason === "string" &&
        (row.role === "operator" || row.role === "system") &&
        typeof row.at === "string" &&
        Number.isFinite(Date.parse(row.at)),
    )
  );
}

async function readReport(role: Role, stationId: string, query: string, signal: AbortSignal, corrections: boolean) {
  const base = stationPath(stationId, "defects");
  const byDescription = new URLSearchParams(query).has("description");
  const unsupported = "当前服务不支持按缺陷描述筛选，请清除描述条件后重试。";
  const get = <T>(path: string) => jsonRequest<T>(role, base + path, signal);
  let data: Report | LegacyReport;
  try {
    const path = `/stats/report${query}`;
    data = corrections
      ? await get<Report>(`${path}${query ? "&" : "?"}includeCorrections=1`).catch((error) => {
          // 老服务明确不识别这个列表选项时保留原查询，不能据状态猜测可订正性。
          if (error instanceof ApiError && error.status === 400 && error.message === "筛选项无效")
            return get<Report>(path);
          throw error;
        })
      : await get<Report>(path);
    if (typeof data.snapshot !== "string" || !/^[a-f0-9]{64}$/.test(data.snapshot)) {
      throw new ApiError("缺陷统计缺少有效的版本信息，请重新加载。", 0);
    }
  } catch (error) {
    if (byDescription) {
      if (
        missingRoute(error) ||
        (error instanceof ApiError && error.status === 400 && error.message === "筛选项无效")
      ) {
        throw new ApiError(unsupported, 400);
      }
      throw error;
    }
    if (!missingRoute(error)) throw error;
    const [items, stats, categories] = await Promise.all([
      get<Defect[]>(query),
      get<Stats>(`/stats${query}`),
      get<ManagedCategory[]>("/categories/manage").catch((reason) => {
        if (!missingRoute(reason) && !missingRoute(reason, "分类资源不存在")) throw reason;
        return get<Category[]>("/categories");
      }),
    ]);
    data = { stationId, items, stats, categories, snapshot: null };
  }
  if (
    !data.stats?.byStatus ||
    !data.stats.byCategory ||
    !data.stats.byDeviceType ||
    !Array.isArray(data.items) ||
    !Array.isArray(data.categories) ||
    !validRemovedCategories(data.categories, data.removedCategories) ||
    (data.snapshot !== null && !managedCatalog(data.categories))
  ) {
    throw new ApiError("缺陷明细、统计或类别数据不完整，请重新加载。", 0);
  }
  if (
    data.stationId !== stationId ||
    data.stats.stationId !== stationId ||
    data.items.some((row) => row.stationId !== stationId)
  ) {
    throw new ApiError("返回的缺陷数据与当前站点不符，请重新加载。", 0);
  }
  if (byDescription && data.supportsDescriptionFilter !== true) {
    throw new ApiError(unsupported, 0);
  }
  const counts: Record<Status, number> = { reported: 0, submitted: 0, returned: 0, archived: 0 };
  for (const item of data.items) {
    if (Object.hasOwn(counts, item.status)) counts[item.status]++;
  }
  if (
    data.items.some((item) => item.withdrawal) ||
    data.items.length !== data.stats.total ||
    (Object.keys(statuses) as Status[]).some((key) => counts[key] !== data.stats.byStatus[key])
  ) {
    throw new ApiError("缺陷明细与统计数量或状态不一致，请重新加载。", 0);
  }
  return data;
}

// Keep the query and its export snapshot together. An invalid range has no active request.
export function useDefectReport(role: Role, stationId: string, query: string | null, corrections = false) {
  const [revision, setRevision] = useState(0);
  const key = useMemo(
    () => ({ role, stationId, query, corrections, revision }),
    [role, stationId, query, corrections, revision],
  );
  const [state, setState] = useState<{ key: typeof key; data?: Report | LegacyReport; error?: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (key.query === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readReport(key.role, key.stationId, key.query, signal, key.corrections).then(
      (data) => {
        if (!signal.aborted) setState({ key, data });
      },
      (error) => {
        if (!signal.aborted) setState({ key, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [key]);
  const current = state?.key === key ? state : undefined;
  return { data: current?.data, error: current?.error, reload: () => setRevision((value) => value + 1) };
}
