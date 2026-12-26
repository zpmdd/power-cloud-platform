import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Download, LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { checkExpiry, errorMessage, identityState, localIdentity } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { type ComparisonSource, type Period, readComparison, verifyComparison } from "./comparison";
import type { OwnerSite } from "./owner-data";

export type CheckedReport = ComparisonSource & { invalidate: (error: string) => void };

export function ComparisonReport({
  sites,
  period: { year, start, end, statistics },
  reload,
  legacy,
  children,
}: {
  sites: OwnerSite[];
  period: Period;
  reload: () => void;
  legacy: ReactNode;
  children: (source: CheckedReport) => ReactNode;
}) {
  const { role } = useStation();
  const query = useMemo(
    () => ({ sites, role, year, start, end, statistics }),
    [sites, role, year, start, end, statistics],
  );
  const [result, setResult] = useState<
    { query: typeof query; source?: ComparisonSource | null; error?: string } | undefined
  >(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void readComparison(query.role, query.sites, query, signal).then(
      (source) => {
        if (!signal.aborted) setResult({ query, source });
      },
      (error) => {
        if (!signal.aborted) setResult({ query, error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [query]);

  const current = result?.query === query ? result : undefined;
  if (current?.source === undefined) return <Pending error={current?.error} reload={reload} />;
  if (current.source === null) {
    return (
      <>
        <p role="status" className="bg-muted rounded-lg px-4 py-3 text-sm">
          旧版服务仅支持逐站查阅，无法核对各站是否来自同一时点，已暂停导出对照 CSV。
        </p>
        {legacy}
      </>
    );
  }
  return children({ ...current.source, invalidate: (error) => setResult({ query, error }) });
}

export function ComparisonDownload({
  source,
  filename,
  csv,
}: {
  source?: CheckedReport;
  filename: string;
  csv: () => string;
}) {
  const { role } = useStation();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  // 切换筛选或身份时即刻取消复查，不让已离开页面的请求触发下载。
  useLayoutEffect(() => () => active.current?.abort(), []);

  async function download() {
    if (!source || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      const account = localIdentity ? identityState.getState().account : undefined;
      await verifyComparison(role, source, controller.signal);
      if (controller.signal.aborted) return;
      if (localIdentity) {
        checkExpiry();
        if (!account || account !== identityState.getState().account) return;
      }
      const link = document.createElement("a");
      link.download = filename;
      link.href = csv();
      link.click();
    } catch (reason) {
      if (!controller.signal.aborted) source.invalidate(`未导出对照表。${errorMessage(reason)}`);
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (!source) return null;
  return (
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={download}>
      {busy ? <LoaderCircle className="animate-spin" /> : <Download />}
      {busy ? "正在核对报表…" : "导出对照 CSV"}
    </Button>
  );
}
