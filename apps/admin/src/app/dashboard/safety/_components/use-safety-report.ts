import { useEffect, useMemo, useState } from "react";

import { ApiError, errorMessage, isSnapshot, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { eventStatuses } from "../../equipment/records";
import { validDay } from "./hazard-ledger";
import {
  missingTicketFields,
  type Overview,
  type SafetyMetric,
  unverifiedTicket,
  validPatrols,
} from "./report-metrics";
import { type Report, reportQuery, safetyPath, weeksInMonth } from "./safety";

type Summary = Report & { snapshot?: string; overview?: Overview };
type Option = "includeSnapshot" | "includeTicketDetails";

// 旧服务只在参数名不受支持时返回这个 400。必须在转换为提示文字前核对状态码。
async function readReport<T>(role: Role, path: string, option: Option, signal: AbortSignal) {
  try {
    const data = await jsonRequest<T>(role, `${path}&${option}=1`, signal);
    return { data, legacy: false };
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 400 && error.message === "查询条件无效")) throw error;
    signal.throwIfAborted();
    return { data: await jsonRequest<T>(role, path, signal), legacy: true };
  }
}

function useReportRequest<T>(path: string | null, option: Option) {
  const { role, month } = useStation();
  const [revision, setRevision] = useState(0);
  // 跨月周在相邻两个月的请求路径可以相同。换月、重试、切换后再切回都需重新查。
  const key = useMemo(() => ({ role, month, path, option, revision }), [role, month, path, option, revision]);
  const [state, setState] = useState<{ key: typeof key; data?: T; legacy?: boolean; error?: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!key.path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readReport<T>(key.role, key.path, key.option, signal).then(
      (result) => {
        if (!signal.aborted) setState({ key, ...result });
      },
      (error) => {
        if (!signal.aborted) setState({ key, error: errorMessage(error) || "报表读取失败，请重试。" });
      },
    );
    return () => controller.abort();
  }, [key]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data,
    legacy: current?.legacy,
    error: current?.error,
    reload: () => setRevision((value) => value + 1),
  };
}

const metrics: SafetyMetric[] = [
  "inspectionCount",
  "hazardCount",
  "submissionCount",
  "returnCount",
  "closedCount",
  "openAtStart",
  "openAtEnd",
];

function monthRange(month: string) {
  const [year, index] = month.split("-").map(Number);
  return { start: `${month}-01`, end: new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10) };
}

function validOverview(overview: Overview | undefined, report: Report, enhanced: boolean) {
  if (
    !overview ||
    overview.stationId !== report.stationId ||
    overview.from !== report.startDate ||
    overview.to !== report.endDate ||
    !validPatrols(overview)
  )
    return false;
  // 同站原号在本期只能属于一个分组，按首次派发日核对两组的范围。
  const patrols = overview.inspections.concat(overview.withdrawnInspections ?? []);
  for (const rows of [overview.events, patrols, overview.tickets]) {
    if (!Array.isArray(rows)) return false;
    const ids = new Set<string>();
    for (const row of rows) {
      if (
        !row ||
        typeof row.id !== "string" ||
        !row.id ||
        ids.has(row.id) ||
        typeof row.title !== "string" ||
        ("stationId" in row && row.stationId !== report.stationId) ||
        typeof row.date !== "string" ||
        !validDay(row.date) ||
        row.date < overview.from ||
        row.date > overview.to
      )
        return false;
      ids.add(row.id);
    }
  }
  return (
    overview.events.every((row) => typeof row.status === "string" && Object.hasOwn(eventStatuses, row.status)) &&
    overview.tickets.every(
      (row) =>
        (row.type === "work" || row.type === "operation") &&
        (!enhanced || !missingTicketFields(row)) &&
        (row.status == null || typeof row.status === "string") &&
        (row.project == null || typeof row.project === "string") &&
        (row.completedAt == null ||
          (typeof row.completedAt === "string" &&
            /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(row.completedAt) &&
            validDay(row.completedAt.slice(0, 10)))),
    )
  );
}

export function useSafetyReport(week: string, project: string) {
  const { month, station } = useStation();
  const query = reportQuery(month, week, project);
  const stats = useReportRequest<Summary>(safetyPath(station.id, `stats?${query}`), "includeSnapshot");
  const range = week ? weeksInMonth(month).find((item) => item.value === week) : monthRange(month);
  const raw = stats.data;
  let error = stats.error;
  if (stats.legacy !== undefined) {
    if (
      !raw ||
      !range ||
      raw.stationId !== station.id ||
      raw.periodType !== (week ? "week" : "month") ||
      raw.period !== (week || month) ||
      raw.startDate !== range.start ||
      raw.endDate !== range.end ||
      (project && Object.hasOwn(raw, "overview")) ||
      ("project" in raw && raw.project !== project)
    ) {
      error = "报表的站点、周期或项目部与查询不符，已停止展示和导出。";
    } else if (
      metrics.some((key) => !Number.isSafeInteger(raw[key]) || raw[key] < 0) ||
      raw.openAtStart + raw.hazardCount - raw.closedCount !== raw.openAtEnd
    ) {
      error = "检查与隐患统计不完整或未销号数量不符，请刷新报表。";
    } else if (!stats.legacy && !isSnapshot(raw.snapshot)) {
      error = "报表缺少有效的版本信息，无法核对同版数据，请刷新报表。";
    } else if (!project && !stats.legacy && !validOverview(raw.overview, raw, true)) {
      error = "本站概览的站点、日期或明细与报表不符，已停止展示和导出。";
    }
  }
  const data = error ? undefined : raw;
  // 新版全站概览和七项统计在同一次读取中返回。项目部查询始终只取七项。
  const separate = useReportRequest<Overview>(
    stats.legacy && data && !project
      ? safetyPath(station.id, `overview?from=${data.startDate}&to=${data.endDate}`)
      : null,
    "includeTicketDetails",
  );
  const invalid = separate.legacy !== undefined && data && !validOverview(separate.data, data, false);
  const separateOverview = invalid ? undefined : separate.data;
  const overview = stats.legacy ? separateOverview : data?.overview;
  return {
    query,
    data,
    error,
    legacy: stats.legacy,
    snapshot: stats.legacy ? undefined : data?.snapshot,
    reload: stats.reload,
    overview: {
      data: overview,
      error: invalid ? "返回的站点、日期或明细与查询不符，请重试。" : separate.error,
      legacy: separate.legacy === true || overview?.tickets.some(missingTicketFields),
      unverified: overview?.tickets.some(unverifiedTicket),
      reload: stats.reload,
    },
  };
}
