import { useEffect } from "react";

import { useSearchParams } from "next/navigation";

export type RecordTarget = { id: string; error?: never } | { id?: never; error: string };

export function readRecordTarget(params: URLSearchParams, stationId: string): RecordTarget | undefined {
  const ids = params.getAll("taskId");
  const stations = params.getAll("station");
  if (!ids.length && !stations.length) return;
  if (ids.length !== 1 || stations.length !== 1 || !stations[0] || !/^prod-[a-f0-9]{32}$/.test(ids[0])) {
    return { error: "记录链接无效，请从站内记录重新打开完整工单。" };
  }
  if (stations[0] !== stationId) return { error: "记录所属电站与当前电站不一致，未打开工单。" };
  return { id: ids[0] };
}

export function RecordLink({ stationId, open }: { stationId: string; open: (target: RecordTarget) => void }) {
  const search = useSearchParams();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (search.toString() !== url.searchParams.toString()) return;
    const target = readRecordTarget(url.searchParams, stationId);
    if (!target) return;
    // Consume the selection once. A subsequent account or station must not inherit it.
    url.searchParams.delete("taskId");
    url.searchParams.delete("station");
    window.history.replaceState(null, "", url);
    open(target);
  }, [search, stationId, open]);
  return null;
}
