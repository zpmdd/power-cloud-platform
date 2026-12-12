import { useEffect, useMemo, useState } from "react";

import { ApiError, errorMessage, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { statusNames, type TerminalRow, taskNames } from "./terminal";

type TerminalList = { stationId: string; items: TerminalRow[]; snapshot: string };
type Result = { rows: TerminalRow[]; exportPath?: string };

// 与台账查询使用的 SQLite lower 一致，只折叠 ASCII 大写字母。
const lower = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

function validRows(rows: (TerminalRow | null)[], stationId: string, query: string): rows is TerminalRow[] {
  const params = new URLSearchParams(query);
  const ids = new Set<string>();
  const code = lower(params.get("code") ?? "");
  const name = lower(params.get("name") ?? "");
  for (const row of rows) {
    if (
      row?.stationId !== stationId ||
      typeof row.id !== "string" ||
      !row.id ||
      ids.has(row.id) ||
      typeof row.code !== "string" ||
      !lower(row.code).includes(code) ||
      typeof row.name !== "string" ||
      !lower(row.name).includes(name) ||
      typeof row.updatedAt !== "string" ||
      !Number.isSafeInteger(row.version) ||
      row.version < 1 ||
      typeof row.taskType !== "string" ||
      !Object.hasOwn(taskNames, row.taskType) ||
      (params.has("taskType") && row.taskType !== params.get("taskType")) ||
      typeof row.status !== "string" ||
      !Object.hasOwn(statusNames, row.status) ||
      (params.has("status") && row.status !== params.get("status")) ||
      (row.codeConflict !== undefined && typeof row.codeConflict !== "boolean") ||
      (row.boundPerson != null && (typeof row.boundPerson.id !== "string" || typeof row.boundPerson.name !== "string"))
    )
      return false;
    ids.add(row.id);
  }
  return true;
}

async function readList(role: Role, stationId: string, query: string, signal: AbortSignal): Promise<Result> {
  const base = stationPath(stationId, "terminals");
  const prefix = query ? `${query}&` : "?";
  let data: TerminalList | TerminalRow[];
  try {
    data = await jsonRequest(role, `${base}${prefix}includeSnapshot=1`, signal);
  } catch (error) {
    // 仅旧服务明确拒绝新增字段时按原条件重查。旧查询不能提供可用于下载的版本。
    if (!(error instanceof ApiError && error.status === 400 && error.message === "筛选字段无效")) throw error;
    signal.throwIfAborted();
    data = await jsonRequest<TerminalRow[]>(role, base + query, signal);
    if (!Array.isArray(data)) throw new ApiError("终端清单格式异常，请刷新重试。", 502);
  }
  const rows = Array.isArray(data) ? data : data?.items;
  if (
    (!Array.isArray(data) && data?.stationId !== stationId) ||
    !Array.isArray(rows) ||
    !validRows(rows, stationId, query)
  ) {
    throw new ApiError("终端清单不完整或与本站筛选条件不符，请刷新重试。", 502);
  }
  if (Array.isArray(data)) return { rows };
  if (!isSnapshot(data.snapshot)) throw new ApiError("终端清单缺少有效版本，无法核对同版数据，请刷新重试。", 502);
  return { rows, exportPath: `${base}/export${prefix}snapshot=${data.snapshot}` };
}

export function useTerminalList(role: Role, stationId: string, query: string) {
  const [revision, setRevision] = useState(0);
  const key = useMemo(() => ({ role, stationId, query, revision }), [role, stationId, query, revision]);
  const [state, setState] = useState<{ key: typeof key; data?: Result; error?: string } | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readList(key.role, key.stationId, key.query, signal).then(
      (data) => {
        if (!signal.aborted) setState({ key, data });
      },
      (error) => {
        if (!signal.aborted) setState({ key, error: errorMessage(error) || "终端清单读取失败，请重试。" });
      },
    );
    return () => controller.abort();
  }, [key]);
  const current = state?.key === key ? state : undefined;
  return { data: current?.data, error: current?.error, reload: () => setRevision((value) => value + 1) };
}
