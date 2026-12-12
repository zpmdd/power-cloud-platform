import { useState } from "react";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";

export type KnowledgeCase = {
  id: string;
  source: "example" | "defect";
  deviceId: string;
  deviceName: string;
  categoryName: string;
  description: string;
  location: string;
  result: string;
  reportedAt: string;
  archivedAt: string | null;
  elapsedSeconds: number | null;
  shared: boolean;
  version: number;
  changedAt: string | null;
};

type Action = { shared: boolean; items: KnowledgeCase[] };
type TableProps = { rows: KnowledgeCase[]; manage: boolean; refresh: () => void };
const pageSize = 10;

function duration(seconds: number | null) {
  if (seconds === null) return "暂无记录";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return [hours && `${hours} 小时`, minutes && `${minutes} 分`, (rest || !seconds) && `${rest} 秒`]
    .filter(Boolean)
    .join(" ");
}

export function CaseTable({ rows, manage, refresh }: TableProps) {
  const { role } = useStation();
  const canWrite = manage && role === "operator";
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<string>();
  const [action, setAction] = useState<Action>();
  const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
  const checked = visible.filter((row) => selected.includes(row.id));
  const publish = checked.filter((row) => !row.shared);
  const cancel = checked.filter((row) => row.shared);

  function goTo(next: number) {
    setSelected([]);
    setPage(next);
  }

  return (
    <>
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5 @xl:px-5">
          <span className="text-muted-foreground mr-auto text-xs" role="status">
            本页已选 {checked.length} 条
          </span>
          <Button size="sm" disabled={!publish.length} onClick={() => setAction({ shared: true, items: publish })}>
            批量共享（{publish.length}）
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!cancel.length}
            onClick={() => setAction({ shared: false, items: cancel })}
          >
            批量取消共享（{cancel.length}）
          </Button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="data-table" aria-label={manage ? "本站共享管理列表" : "本站已共享案例"}>
          <thead>
            <tr>
              {canWrite && (
                <th className="w-8 pr-0">
                  <input
                    type="checkbox"
                    className="size-4 accent-(--series-primary)"
                    aria-label="全选本页"
                    checked={checked.length === visible.length}
                    ref={(element) => {
                      if (element) element.indeterminate = checked.length > 0 && checked.length < visible.length;
                    }}
                    onChange={(event) => setSelected(event.target.checked ? visible.map((row) => row.id) : [])}
                  />
                </th>
              )}
              <th>设备与位置</th>
              <th className="hidden @2xl:table-cell">故障类别与描述</th>
              <th className="hidden @5xl:table-cell">报缺至归档</th>
              {manage && <th className="hidden @3xl:table-cell">共享状态</th>}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id} className={selected.includes(row.id) ? "bg-(--series-primary)/5" : undefined}>
                {canWrite && (
                  <td className="pr-0">
                    <input
                      type="checkbox"
                      className="size-4 accent-(--series-primary)"
                      aria-label={`选择${row.deviceName} ${row.categoryName} ${row.id}`}
                      checked={selected.includes(row.id)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id),
                        )
                      }
                    />
                  </td>
                )}
                <td>
                  <div className="font-medium">{row.deviceName}</div>
                  <div className="text-muted-foreground max-w-44 truncate text-xs">{row.location || "位置未登记"}</div>
                  <div className="mt-1 @2xl:hidden">{row.categoryName}</div>
                  {manage && (
                    <div className="mt-1 text-xs @3xl:hidden">
                      <ShareStatus shared={row.shared} />
                    </div>
                  )}
                </td>
                <td className="hidden @2xl:table-cell">
                  <div className="font-medium">{row.categoryName}</div>
                  <p className="text-muted-foreground mt-1 line-clamp-2 max-w-sm text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-normal">
                    {row.description}
                  </p>
                </td>
                <td className="hidden @5xl:table-cell">{duration(row.elapsedSeconds)}</td>
                {manage && (
                  <td className="hidden @3xl:table-cell">
                    <ShareStatus shared={row.shared} />
                  </td>
                )}
                <td className="text-right">
                  <div className="flex flex-col items-end justify-end gap-1 @xl:flex-row">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-(--series-primary)"
                      aria-label={`${row.deviceName} ${row.categoryName} 详情`}
                      onClick={() => setDetail(row.id)}
                    >
                      详情
                    </Button>
                    {canWrite && (
                      <Button
                        variant={row.shared ? "ghost" : "outline"}
                        size="sm"
                        onClick={() => setAction({ shared: !row.shared, items: [row] })}
                      >
                        {row.shared ? "取消共享" : "共享"}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 border-t px-4 py-3 text-xs tabular-nums">
        <span className="mr-auto">共 {rows.length} 条</span>
        {rows.length > pageSize && (
          <>
            <span>
              第 {page + 1} / {Math.ceil(rows.length / pageSize)} 页
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="上一页"
              disabled={!page}
              onClick={() => goTo(page - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="下一页"
              disabled={(page + 1) * pageSize >= rows.length}
              onClick={() => goTo(page + 1)}
            >
              <ChevronRight />
            </Button>
          </>
        )}
      </div>
      {detail && <CaseDetail id={detail} manage={manage} close={() => setDetail(undefined)} />}
      {action && <ShareDialog action={action} close={() => setAction(undefined)} refresh={refresh} />}
    </>
  );
}

function ShareStatus({ shared }: { shared: boolean }) {
  return (
    <span className={shared ? "text-(--series-secondary)" : "text-muted-foreground"}>
      {shared ? "已共享" : "未共享"}
    </span>
  );
}

function CaseDetail({ id, manage, close }: { id: string; manage: boolean; close: () => void }) {
  const { station, role } = useStation();
  const prefix = manage ? "knowledge/shares/" : "knowledge/";
  const detail = useResource<KnowledgeCase>(role, stationPath(station.id, prefix + encodeURIComponent(id)));
  const row = detail.data;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader className="pr-6">
          <DialogTitle>{row ? `${row.deviceName} · ${row.categoryName}` : "案例详情"}</DialogTitle>
          <DialogDescription>
            {station.name}
            {row && (row.source === "example" ? " · 独立虚构案例" : " · 已归档缺陷")}
          </DialogDescription>
        </DialogHeader>
        {!row && <Pending {...detail} />}
        {row && (
          <dl className="grid min-w-0 gap-3 text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere]">
            {[
              ["案例编号", row.id],
              ["设备编号", row.deviceId],
              ["故障位置", row.location || "未登记"],
              ["故障描述", row.description],
              ["处理结果", row.result || "未记录"],
              ["报缺时间", timestamp(row.reportedAt)],
              ["归档时间", row.archivedAt ? timestamp(row.archivedAt) : "未记录"],
              ["报缺至归档", duration(row.elapsedSeconds)],
              ["共享状态", row.shared ? "本站已共享" : "未共享"],
              ["共享变更", row.changedAt ? timestamp(row.changedAt) : "暂无记录"],
            ].map(([name, value]) => (
              <div key={name} className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="whitespace-pre-wrap tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShareDialog({ action, close, refresh }: { action: Action; close: () => void; refresh: () => void }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const label = action.shared ? "共享至本站知识库" : "取消共享";

  function save() {
    const items = action.items.map(({ id, version }) => ({ id, version }));
    void execute(
      (signal) =>
        jsonRequest<{ items: { id: string; version: number }[] }>(
          role,
          stationPath(station.id, "knowledge/shares"),
          signal,
          { method: "POST", body: { shared: action.shared, items } },
        ),
      (result) => {
        toast.success(`${result.items.length} 条案例已${label}`);
        refresh();
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader className="pr-6">
          <DialogTitle>
            {label} · {action.items.length} 条
          </DialogTitle>
          <DialogDescription>
            {station.name} ·{" "}
            {action.shared ? "共享后，本站授权角色可在知识中心查阅。" : "案例将从本站知识中心移除，原记录保留。"}
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y text-[0.8125rem]">
          {action.items.map((row) => (
            <li key={row.id} className="space-y-1 py-2">
              <div className="font-medium">
                {row.deviceName} · {row.categoryName}
              </div>
              <p className="text-muted-foreground line-clamp-2 [overflow-wrap:anywhere]">{row.description}</p>
            </li>
          ))}
        </ul>
        <Failure failure={failure} onRefresh={refresh} />
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            返回
          </Button>
          <Button onClick={save} disabled={busy || failure?.conflict}>
            {busy ? "保存中…" : `确认${label}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
