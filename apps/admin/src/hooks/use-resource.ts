"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError, errorMessage, jsonRequest } from "@/lib/api";
import type { Role } from "@/lib/power";

// Scope every response to its originating role and complete resource path.
// A role switch hides prior data synchronously, even before effect cleanup.
export function useResource<T>(role: Role, path: string | null) {
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify([role, path, revision]);
  const [state, setState] = useState<{ key: string; data?: T; error?: string } | undefined>(undefined);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void jsonRequest<T>(role, path, signal).then(
      (data) => {
        if (!signal.aborted) setState({ key, data });
      },
      (error) => {
        if (!signal.aborted) setState({ key, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [role, path, key]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    reload: () => setRevision((value) => value + 1),
    replace: (data: T) => setState({ key, data }),
  };
}

export function useOperation() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; conflict: boolean } | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);

  async function execute<T>(work: (signal: AbortSignal) => Promise<T>, done: (data: T) => void) {
    if (active.current || failure?.conflict) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFailure(undefined);
    try {
      const data = await work(controller.signal);
      if (!controller.signal.aborted) done(data);
    } catch (error) {
      if (!controller.signal.aborted) {
        setFailure({ message: errorMessage(error), conflict: error instanceof ApiError && error.status === 409 });
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return { busy, failure, execute };
}
