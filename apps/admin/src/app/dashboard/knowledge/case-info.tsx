import { useRef, useState } from "react";

import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Role, roles } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { localTimeText } from "../defects/elapsed";
import { CasePhotos } from "./case-photos";
import { duration, matchesCase, samePublication } from "./case-source";
import { NoteHistory } from "./share-notes";

export type KnowledgeCase = {
  id: string;
  stationId: string;
  source: "example" | "defect";
  sourceVersion: number | null;
  deviceId: string;
  deviceType: string;
  deviceName: string;
  categoryId?: string | null;
  categoryName: string;
  currentCategoryName: string | null;
  categoryVersion: number | null;
  categoryEnabled: boolean | null;
  description: string;
  location: string;
  result: string;
  discoveredAt?: string | null;
  recoveredAt?: string | null;
  recoverySeconds?: number | null;
  reportedAt: string | null;
  archivedAt: string | null;
  elapsedSeconds: number | null;
  limitHours: number | null;
  limitStatus: "over" | "within" | null;
  shared: boolean;
  version: number;
  changedAt: string | null;
};

type Change = {
  action: "share" | "withdraw";
  version: number;
  sourceVersion: number | null;
  changedAt: string;
  role: Role;
  note: string;
};

export function recorded(at: string | null | undefined, missing = "未记录") {
  return localTimeText(at) ?? missing;
}

export function sourceLabel(row: KnowledgeCase) {
  if (row.source === "example") return "独立虚构案例";
  return row.sourceVersion == null ? "已归档缺陷" : `已归档缺陷 V${row.sourceVersion}`;
}

export function Timing({ row, detail = false }: { row: KnowledgeCase; detail?: boolean }) {
  const labels = { over: "超过时限", within: "时限内" };
  return (
    <div className="space-y-0.5 tabular-nums">
      {!detail && (
        <div>
          <span className="text-muted-foreground mr-2 text-xs">发现至恢复</span>
          {duration(row.recoverySeconds)}
        </div>
      )}
      <div>
        {!detail && <span className="text-muted-foreground mr-2 text-xs">报缺至归档</span>}
        {duration(row.elapsedSeconds)}
        {row.limitStatus && (
          <span className={row.limitStatus === "over" ? "text-destructive ml-2" : "ml-2 text-(--series-secondary)"}>
            {labels[row.limitStatus]}
          </span>
        )}
      </div>
      <div className="text-muted-foreground text-xs">
        流程时限 {row.limitHours == null ? "未记录" : `${row.limitHours} 小时`}
        {row.categoryEnabled === false && " · 类别已停用"}
      </div>
    </div>
  );
}

export function ShareHistory({ id }: { id: string }) {
  const { station, role } = useStation();
  const history = useResource<Change[]>(
    role,
    stationPath(station.id, `knowledge/shares/${encodeURIComponent(id)}/history`),
  );
  return (
    <section className="min-w-0 space-y-2 border-t pt-3">
      <h3 className="text-sm font-semibold">共享记录</h3>
      {!history.data && <Pending {...history} />}
      {history.data?.length === 0 && <p className="text-muted-foreground text-sm">暂无共享记录。</p>}
      <ol className="divide-y text-sm">
        {history.data?.map((change) => (
          <li key={change.version} className="space-y-1 py-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-medium">
                {change.action === "share" ? "共享" : "取消共享"} · V{change.version}
              </span>
              <time className="text-muted-foreground tabular-nums">{recorded(change.changedAt)}</time>
            </div>
            <div className="text-muted-foreground">
              {roles[change.role].name}
              {change.sourceVersion != null && ` · 工单 V${change.sourceVersion}`}
            </div>
            {change.note && <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{change.note}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CaseDetail({
  id,
  manage,
  close,
  allowOriginal = true,
}: {
  id: string;
  manage: boolean;
  close: () => void;
  allowOriginal?: boolean;
}) {
  const { station, role } = useStation();
  const heading = useRef<HTMLHeadingElement>(null);
  const prefix = manage ? "knowledge/shares/" : "knowledge/";
  const path = stationPath(station.id, prefix + encodeURIComponent(id));
  const detail = useResource<KnowledgeCase>(role, path);
  const [imagesOpen, setImagesOpen] = useState(false);
  const original = detail.data && matchesCase(detail.data, station.id, id, manage) ? detail.data : undefined;
  const check = useResource<KnowledgeCase>(role, imagesOpen && original ? path : null);
  const changed = original && check.data && !samePublication(original, check.data, station.id, manage);
  const row = changed || check.error ? undefined : original;
  function reload() {
    setImagesOpen(false);
    detail.reload();
  }
  function error() {
    if (check.error) return `无法核对共享状态（${check.error}），已收起旧详情。请重试。`;
    if (changed) return "案例已变更，已收起旧详情。请重新加载后再核对原单附图。";
    return detail.data ? "案例与本站记录不符或已取消共享，请重新加载。" : detail.error;
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="grid-rows-[auto_minmax(0,1fr)_auto] wrap-anywhere sm:max-w-3xl"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            案例详情
          </DialogTitle>
        </DialogHeader>
        {!row && <Pending reload={reload} error={error()} />}
        {row && (
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-1">
            <dl className="grid min-w-0 gap-x-5 gap-y-3 leading-relaxed text-[length:var(--work-body)] sm:grid-cols-2">
              {[
                ["设备名称", row.deviceName],
                ["故障类别", row.categoryName],
                ["设备类型", row.deviceType],
                ["设备编号", row.deviceId],
                ["案例编号", row.id],
                ["案例来源", sourceLabel(row)],
                ["站内位置", row.location || "未登记"],
                ["故障描述", row.description || "未记录"],
                ["处理结果", row.result || "未记录"],
                ["发现时间", recorded(row.discoveredAt, "未知")],
                ["恢复时间", recorded(row.recoveredAt)],
                ["发现至恢复", duration(row.recoverySeconds)],
                ["报缺时间", recorded(row.reportedAt)],
                ["归档时间", recorded(row.archivedAt)],
                [
                  "当前类别",
                  (row.currentCategoryName ?? "未记录") +
                    (row.categoryVersion == null ? "" : ` · V${row.categoryVersion}`),
                ],
              ].map(([name, value]) => (
                <div
                  key={name}
                  className={`grid grid-cols-[5em_minmax(0,1fr)] gap-2 ${["站内位置", "故障描述", "处理结果"].includes(name) ? "col-span-full" : ""}`}
                >
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="whitespace-pre-wrap tabular-nums">{value}</dd>
                </div>
              ))}
              <div className="grid grid-cols-[5em_minmax(0,1fr)] gap-2">
                <dt className="text-muted-foreground">报缺至归档</dt>
                <dd>
                  <Timing row={row} detail />
                </dd>
              </div>
              <div className="grid grid-cols-[5em_minmax(0,1fr)] gap-2">
                <dt className="text-muted-foreground">共享状态</dt>
                <dd>
                  {row.shared ? "本站已共享" : "未共享"} · V{row.version}
                  {row.changedAt && <p className="text-muted-foreground text-sm">最近变更 {recorded(row.changedAt)}</p>}
                </dd>
              </div>
            </dl>
            {allowOriginal && row.source === "defect" && (
              <CasePhotos
                key={JSON.stringify([role, path, row.version, row.sourceVersion])}
                row={row}
                open={imagesOpen}
                toggle={() => setImagesOpen(!imagesOpen)}
                verified={Boolean(check.data)}
                recheck={check.reload}
              />
            )}
            {manage && <NoteHistory row={row} />}
            {manage && <ShareHistory id={row.id} />}
          </div>
        )}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
