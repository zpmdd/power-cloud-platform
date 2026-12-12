import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";

type RequestState = { message: string; conflict: boolean };

// 试算只针对当前站点、版本和输入。快速修改时取消旧请求并立即隐藏旧结果。
export function usePreview<T>(resource: string, body: Record<string, unknown> | null) {
  const { station, role } = useStation();
  const [revision, retry] = useState(0);
  const path = stationPath(station.id, resource);
  const payload = body && role === "operator" ? JSON.stringify(body) : null;
  const key = JSON.stringify([role, path, payload, revision]);
  const [state, setState] = useState<{ key: string; data?: T; failure?: RequestState } | undefined>(undefined);
  useEffect(() => {
    if (!payload) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(() => {
      void jsonRequest<T>(role, path, signal, { method: "POST", body: JSON.parse(payload) }).then(
        (data) => {
          if (!signal.aborted) setState({ key, data });
        },
        (error) => {
          if (!signal.aborted)
            setState({
              key,
              failure: { message: errorMessage(error), conflict: error instanceof ApiError && error.status === 409 },
            });
        },
      );
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, role, path, payload]);
  const current = state?.key === key ? state : undefined;
  return {
    data: current?.data,
    failure: current?.failure,
    pending: Boolean(payload && !current),
    retry: () => retry((n) => n + 1),
  };
}

export function PreviewStatus({
  pending,
  failure,
  retry,
  refresh,
}: {
  pending: boolean;
  failure?: RequestState;
  retry: () => void;
  refresh: () => void;
}) {
  if (pending)
    return (
      <p role="status" className="text-muted-foreground text-xs">
        正在更新预览…
      </p>
    );
  if (!failure) return null;
  return (
    <div className="space-y-2">
      <Failure failure={failure} onRefresh={refresh} />
      {!failure.conflict && (
        <Button size="sm" variant="outline" onClick={retry}>
          重新试算
        </Button>
      )}
    </div>
  );
}
