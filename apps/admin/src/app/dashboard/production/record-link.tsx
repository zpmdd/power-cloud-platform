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

// 有记录参数时，工单定位或它的错误提示优先。一起清掉同一链接的菜单目标，避免下一次渲染切走。
export function consumeRecordTarget(params: URLSearchParams, stationId: string) {
  const target = readRecordTarget(params, stationId);
  if (!target) return;
  params.delete("taskId");
  params.delete("station");
  params.delete("menu");
  return target;
}

export function RecordLink({ stationId, open }: { stationId: string; open: (target: RecordTarget) => void }) {
  const search = useSearchParams();
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname !== "/dashboard/production" || search.toString() !== url.searchParams.toString()) return;
    const target = consumeRecordTarget(url.searchParams, stationId);
    if (!target) return;
    window.history.replaceState(null, "", url);
    open(target);
  }, [search, stationId, open]);
  return null;
}
