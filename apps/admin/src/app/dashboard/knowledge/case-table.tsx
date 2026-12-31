import { useId, useRef, useState } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { CaseDetail, type KnowledgeCase, recorded, sourceLabel, Timing } from "./case-info";

type Action = { stationId: string; shared: boolean; items: KnowledgeCase[]; filters?: Record<string, string> };
type Preview = Action & { trigger: HTMLButtonElement | null };
type TableProps = { rows: KnowledgeCase[]; manage: boolean; refresh: () => void; filters?: Record<string, string> };
const pageSize = 10;

function references(rows: KnowledgeCase[]) {
  return rows.map(({ id, version, sourceVersion, categoryVersion }) => ({
    id,
    version,
    sourceVersion,
    categoryVersion,
  }));
}

export function useSharePreview(filters?: Record<string, string>) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [action, setAction] = useState<Preview>();

  function preview(shared: boolean, chosen: KnowledgeCase[]) {
    // 核对期间按钮会暂时禁用，打开预览时已无法读到原焦点。
    const trigger = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    void execute(async (signal) => {
      const result = await jsonRequest<Action>(role, stationPath(station.id, "knowledge/shares/preview"), signal, {
        method: "POST",
        body: { shared, items: references(chosen), filters },
      });
      if (
        result.stationId !== station.id ||
        result.shared !== shared ||
        result.items.length !== chosen.length ||
        result.items.some((row, i) => row.id !== chosen[i].id || row.version !== chosen[i].version)
      ) {
        throw new ApiError("预览与本页所选案例不一致，请刷新后重新选择。", 409);
      }
      return { ...result, filters, trigger };
    }, setAction);
  }
  return { busy, failure, action, setAction, preview };
}

export function CaseTable({ rows, manage, refresh, filters }: TableProps) {
  const { role, station } = useStation();
  const { busy, failure, action, setAction, preview } = useSharePreview(filters);
  const blocked = busy || failure?.conflict;
  const canWrite = manage && role === "operator";
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [detail, setDetail] = useState<string>();
  const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
  const checked = visible.filter((row) => selected.includes(row.id));
  const publish = checked.filter((row) => !row.shared);
  const cancel = checked.filter((row) => row.shared);

  function goTo(next: number) {
    setSelected([]);
    setAction(undefined);
    setPage(next);
  }

  return (
    <>
      <Failure failure={failure} onRefresh={refresh} />
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-2.5 @xl:px-5">
          <span className="text-muted-foreground mr-auto text-xs" role="status">
            {busy ? "正在核对归档及共享版本…" : `本页已选 ${checked.length} 条`}
          </span>
          <Button size="sm" disabled={blocked || !publish.length} onClick={() => preview(true, publish)}>
            批量共享（{publish.length}）
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={blocked || !cancel.length}
            onClick={() => preview(false, cancel)}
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
                    disabled={blocked}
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
              <th className="hidden @5xl:table-cell">恢复用时与消缺流程</th>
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
                      disabled={blocked}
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
                <td className="min-w-24 wrap-anywhere whitespace-normal">
                  <div className="flex flex-wrap items-baseline gap-x-2 font-medium">
                    {row.deviceName}
                    <span className="text-muted-foreground text-xs font-normal" title={row.id}>
                      {row.source === "defect" ? `#${row.id.slice(0, 8)}` : "独立示例"}
                    </span>
                  </div>
                  <div className="text-muted-foreground max-w-56 text-xs wrap-anywhere whitespace-pre-wrap">
                    {row.location || "位置未登记"}
                  </div>
                  {manage && (
                    <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-1 text-xs tabular-nums">
                      发现时间{" "}
                      <span className="whitespace-nowrap">{recorded(row.discoveredAt, "未知").slice(0, 16)}</span>
                    </div>
                  )}
                  <div className="mt-1 max-w-44 space-y-1 text-xs [overflow-wrap:anywhere] whitespace-normal @2xl:hidden">
                    <p>{row.categoryName}</p>
                    <p className="text-muted-foreground line-clamp-2">{row.description || "描述未记录"}</p>
                    <Timing row={row} />
                  </div>
                  {manage && (
                    <div className="mt-1 text-xs @3xl:hidden">
                      <ShareStatus shared={row.shared} />
                    </div>
                  )}
                </td>
                <td className="hidden @2xl:table-cell">
                  <div className="max-w-sm font-medium [overflow-wrap:anywhere] whitespace-normal">
                    {row.categoryName}
                  </div>
                  <p className="text-muted-foreground mt-1 line-clamp-2 max-w-sm text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-normal">
                    {row.description || "描述未记录"}
                  </p>
                  <div className="mt-1 @5xl:hidden">
                    <Timing row={row} />
                  </div>
                </td>
                <td className="hidden @5xl:table-cell">
                  <Timing row={row} />
                </td>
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
                      aria-label={`${row.deviceName} ${row.categoryName} 详情 ${row.id}`}
                      disabled={busy}
                      onClick={() => setDetail(row.id)}
                    >
                      详情
                    </Button>
                    {canWrite && (
                      <Button
                        variant="ghost"
                        aria-label={`${row.shared ? "取消共享" : "共享"} ${row.deviceName} · ${row.id}`}
                        size="sm"
                        disabled={blocked}
                        onClick={() => preview(!row.shared, [row])}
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
              disabled={busy || !page}
              onClick={() => goTo(page - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="下一页"
              disabled={busy || (page + 1) * pageSize >= rows.length}
              onClick={() => goTo(page + 1)}
            >
              <ChevronRight />
            </Button>
          </>
        )}
      </div>
      {detail && (
        <CaseDetail
          key={JSON.stringify([role, station.id, manage, detail])}
          id={detail}
          manage={manage}
          close={() => setDetail(undefined)}
        />
      )}
      {canWrite && action && <ShareDialog action={action} close={() => setAction(undefined)} refresh={refresh} />}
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

export function ShareDialog({ action, close, refresh }: { action: Preview; close: () => void; refresh: () => void }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const [note, setNote] = useState("");
  const noteId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const label = action.shared ? "共享至本站知识库" : "取消共享";

  function save() {
    const items = references(action.items);
    void execute(
      (signal) =>
        jsonRequest<{ items: { id: string; version: number }[] }>(
          role,
          stationPath(station.id, "knowledge/shares"),
          signal,
          { method: "POST", body: { shared: action.shared, items, note: note.trim(), filters: action.filters } },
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
      <DialogContent
        className="wrap-anywhere sm:max-w-2xl"
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          heading.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={action.trigger ? (event) => restoreButtonFocus(action.trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {label}预览 · {action.items.length} 条
          </DialogTitle>
          <DialogDescription>
            {station.name} ·{" "}
            {action.shared ? "共享后，本站授权角色可在知识中心查阅。" : "案例将从本站知识中心移除，原记录保留。"}
          </DialogDescription>
        </DialogHeader>
        <ul className="min-w-0 divide-y text-sm">
          {action.items.map((row) => (
            <li key={row.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
              <div className="font-medium">
                {row.deviceName} · {row.categoryName}
              </div>
              <p className="text-muted-foreground">
                {sourceLabel(row)} · 共享 V{row.version} · 案例编号 {row.id}
              </p>
              <p>位置 · {row.location || "未登记"}</p>
              <div className="text-muted-foreground grid gap-x-3 gap-y-1 tabular-nums sm:grid-cols-2">
                <span>发现 {recorded(row.discoveredAt, "未知")}</span>
                <span>恢复 {recorded(row.recoveredAt)}</span>
                <span>报缺 {recorded(row.reportedAt)}</span>
                <span>归档 {recorded(row.archivedAt)}</span>
              </div>
              <p className="whitespace-pre-wrap">故障描述 · {row.description || "未记录"}</p>
              <p className="whitespace-pre-wrap">处理结果 · {row.result || "未记录"}</p>
              <Timing row={row} />
            </li>
          ))}
        </ul>
        {!action.shared && (
          <label className="grid gap-2 text-sm" htmlFor={noteId}>
            取消原因（选填）
            <Textarea
              id={noteId}
              placeholder="原因将保存在本站共享记录中"
              value={note}
              maxLength={1000}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}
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
