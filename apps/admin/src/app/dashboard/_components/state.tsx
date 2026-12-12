import type { ReactNode } from "react";

import { CircleAlert, Inbox, LoaderCircle, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";

export function Pending({ error, reload }: { error?: string; reload: () => void }) {
  if (error)
    return (
      <div
        role="alert"
        className="bg-destructive/5 text-destructive flex flex-wrap items-center justify-center gap-2 rounded-lg p-4 text-sm"
      >
        <CircleAlert className="size-4" />
        {error}
        <Button variant="outline" size="sm" onClick={reload}>
          <RefreshCw />
          重试
        </Button>
      </div>
    );
  return (
    <div role="status" className="text-muted-foreground flex items-center justify-center gap-2 py-12 text-sm">
      <LoaderCircle className="size-4 motion-safe:animate-spin" />
      正在加载数据…
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="text-muted-foreground flex flex-col items-center gap-3 p-8 text-center text-sm">
      <Inbox className="size-6" />
      {children}
    </div>
  );
}

export function Failure({
  failure,
  onRefresh,
}: {
  failure?: { message: string; conflict: boolean };
  onRefresh?: () => void;
}) {
  if (!failure) return null;
  return (
    <div
      role="alert"
      className="bg-destructive/5 text-destructive flex flex-wrap items-center gap-2 rounded-lg p-3 text-sm"
    >
      <CircleAlert className="size-4" />
      {failure.message}
      {failure.conflict && onRefresh && (
        <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
          <RefreshCw />
          重新加载
        </Button>
      )}
    </div>
  );
}
