"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { ApiError, checkExpiry, errorMessage, jsonRequest, sessionSignal } from "@/lib/api";
import type { Role } from "@/lib/power";

// 切回相同路径也是一次新查询。相同的字面路径不能让上次结果在加载时重新出现。
export function useResource<T>(role: Role, path: string | null, scope?: string) {
  const [revision, setRevision] = useState(0);
  const key = useMemo(() => ({ role, path, scope, revision }), [role, path, scope, revision]);
  const [state, setState] = useState<{ key: typeof key; data?: T; error?: string; errorStatus?: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void jsonRequest<T>(role, path, signal).then(
      (data) => {
        if (!signal.aborted) setState({ key, data });
      },
      (error) => {
        if (signal.aborted) return;
        setState({
          key,
          error: errorMessage(error),
          errorStatus: error instanceof ApiError ? error.status : undefined,
        });
      },
    );
    return () => controller.abort();
  }, [role, path, key]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    ...(current?.errorStatus !== undefined ? { errorStatus: current.errorStatus } : {}),
    reload: () => setRevision((value) => value + 1),
    replace: (data: T) => setState({ key, data }),
  };
}

export function useOperation({ readOnly = false } = {}) {
  const [session] = useState(sessionSignal);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; conflict: boolean } | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);

  async function execute<T>(work: (signal: AbortSignal) => Promise<T>, done: (data: T) => void) {
    if (session) checkExpiry();
    if (session?.aborted || active.current || (!readOnly && failure?.conflict)) return;
    const controller = new AbortController();
    // 同一次操作可能先读文件再提交，或写后再查。换号时连同尚未发出的步骤一起取消。
    const signal = session ? AbortSignal.any([controller.signal, session]) : controller.signal;
    active.current = controller;
    setBusy(true);
    setFailure(undefined);
    try {
      const data = await work(signal);
      if (!signal.aborted) done(data);
    } catch (error) {
      if (!signal.aborted) {
        setFailure({ message: errorMessage(error), conflict: error instanceof ApiError && error.status === 409 });
      }
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return { busy, failure, execute };
}
