import { useState } from "react";

import { ArrowLeft, ChevronRight, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { DeviceDetail } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { CurrentDuration } from "../defects/current-duration";
import { type Defect, type Detail, detailPath, elapsedText, queryFor, timeText } from "../defects/defects";
import { StatusLabel } from "../defects/fields";
import { RecordBody } from "../records/record-detail";

function DefectRecord({ row, refresh }: { row: Defect; refresh: () => void }) {
  const { station, role } = useStation();
  const detail = useResource<Detail>(role, detailPath(station.id, row.id));
  const item = detail.data;
  if (!item) return <Pending {...detail} />;
  if (item.stationId !== station.id || item.deviceId !== row.deviceId || item.id !== row.id) {
    return <Pending error="缺陷详情与本站所选设备或单号不匹配" reload={refresh} />;
  }
  if (item.version !== row.version || item.status !== row.status) {
    return <Pending error="缺陷记录已变化，请重新加载当前设备的记录" reload={refresh} />;
  }
  if (!Array.isArray(item.history)) return <Pending error="未能读取缺陷处理历史" reload={detail.reload} />;
  const submissions = item.history.filter((event) => event.action === "submit");
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">缺陷单号 · {item.id}</p>
      <dl className="grid gap-2 rounded-lg border p-3 text-xs tabular-nums sm:grid-cols-2">
        {[
          ["发现时间", timeText(item.discoveredAt)],
          ["开始处理", timeText(item.startedAt)],
          ["本次恢复", timeText(item.recoveredAt)],
          ["归档时间", timeText(item.archivedAt)],
          ["发现至记录恢复", elapsedText(item.recoverySeconds)],
          ["报缺至归档", elapsedText(item.elapsedSeconds)],
        ].map(([label, value]) => (
          <div key={label} className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <CurrentDuration item={item} detail />
      {submissions.length > 1 && (
        <details className="space-y-2 text-xs">
          <summary className="cursor-pointer text-(--series-primary)">查看历次提交的恢复记录</summary>
          {submissions.map((event) => (
            <p key={event.version}>
              V{event.version} · 恢复时间 {timeText(event.recoveredAt)} · 发现至记录恢复{" "}
              {elapsedText(event.recoverySeconds)}
            </p>
          ))}
        </details>
      )}
      <RecordBody record={item} />
    </div>
  );
}

export function DeviceDefects({ device }: { device: DeviceDetail }) {
  const { station, role } = useStation();
  const [selected, setSelected] = useState("");
  const path = stationPath(station.id, `defects${queryFor({ deviceId: device.id })}`);
  const list = useResource<Defect[]>(role, path);
  if (!list.data) return <Pending {...list} />;
  if (
    !Array.isArray(list.data) ||
    list.data.some((row) => row.stationId !== station.id || row.deviceId !== device.id || !row.id) ||
    new Set(list.data.map((row) => row.id)).size !== list.data.length
  ) {
    return <Pending error="缺陷记录与本站设备不匹配或存在重复单号" reload={list.reload} />;
  }
  const active = list.data.find((row) => row.id === selected);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {active ? (
          <Button variant="outline" size="sm" onClick={() => setSelected("")}>
            <ArrowLeft />
            返回缺陷列表
          </Button>
        ) : (
          <h3 className="panel-title min-w-0 wrap-anywhere">
            {device.name} · {list.data.length} 条缺陷记录
          </h3>
        )}
        <Button variant="outline" size="icon-sm" title="刷新缺陷记录" aria-label="刷新缺陷记录" onClick={list.reload}>
          <RefreshCw />
        </Button>
      </div>
      <p className="text-muted-foreground text-(length:--work-note)">东八区 · 记录时长不代表停机时长</p>
      {active && <DefectRecord key={active.id} row={active} refresh={list.reload} />}
      {!list.data.length && <Empty>该设备暂无缺陷记录</Empty>}
      {!active && list.data.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {list.data.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="hover:bg-muted flex w-full items-center gap-2 p-3 text-left"
                onClick={() => setSelected(row.id)}
              >
                <span className="min-w-0 flex-1 space-y-1.5 [overflow-wrap:anywhere]">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {row.categoryName}
                    <StatusLabel status={row.status} />
                  </span>
                  <span className="line-clamp-2 whitespace-pre-wrap">{row.description}</span>
                  <span className="text-muted-foreground block text-xs">
                    报缺时间 {timeText(row.reportedAt)} · V{row.version}
                  </span>
                  <span className="text-muted-foreground block text-xs">单号 {row.id}</span>
                </span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
