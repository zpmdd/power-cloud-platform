import { ArrowLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { focusDirectoryTitle } from "../organization/directory-actions";
import { RegisterFields, type RegisterRow } from "./register-details";
import { matchesPreview, type Preview } from "./register-import-file";
import { useRegisterDetail } from "./register-navigation";

type BatchSummary = {
  id: string;
  stationId: string;
  role: Role;
  at: string;
  total: number;
  imported: number;
  unchanged: number;
};

export type Batch = BatchSummary & { rows: (RegisterRow & { line: number })[] };

function BatchInfo({ batch }: { batch: BatchSummary }) {
  return (
    <div className="min-w-0 space-y-1 text-left">
      <p className="font-medium">
        {timestamp(batch.at)} · {roles[batch.role].name}
      </p>
      <p>
        共 {batch.total} 行 · 已导入 {batch.imported} 行 · 跳过未变更 {batch.unchanged} 行
      </p>
      <p className="text-muted-foreground text-sm wrap-anywhere">批次 {batch.id}</p>
    </div>
  );
}

function BatchList({ select, restoreRow }: Pick<ReturnType<typeof useRegisterDetail>, "select" | "restoreRow">) {
  const { role, station } = useStation();
  const batches = useResource<BatchSummary[]>(role, stationPath(station.id, "assets/register/imports"));
  if (!batches.data) return <Pending {...batches} />;
  if (batches.data.some((item) => item.stationId !== station.id)) {
    return <Pending error="导入记录与当前站点不匹配" reload={batches.reload} />;
  }
  if (!batches.data.length) return <Empty>本站暂无成功导入的批次</Empty>;
  return (
    <ol className="divide-y">
      {batches.data.map((batch) => (
        <li key={batch.id}>
          <button
            ref={restoreRow}
            value={batch.id}
            type="button"
            className="hover:bg-muted flex w-full items-center justify-between gap-2 rounded-md p-3"
            onClick={() => select(batch.id)}
          >
            <BatchInfo batch={batch} />
            <ChevronRight className="size-4 shrink-0" />
          </button>
        </li>
      ))}
    </ol>
  );
}

function BatchDetail({ id, report }: { id: string; report?: Preview }) {
  const { role, station } = useStation();
  const result = useResource<Batch>(role, stationPath(station.id, `assets/register/imports/${encodeURIComponent(id)}`));
  const batch = result.data;
  if (!batch) return <Pending {...result} />;
  if (
    batch.id !== id ||
    batch.stationId !== station.id ||
    !Array.isArray(batch.rows) ||
    !batch.rows.every(Boolean) ||
    batch.rows.some((row) => row.stationId !== station.id)
  ) {
    return <Pending error="批次明细与当前站点或批次不匹配" reload={result.reload} />;
  }
  if (report && !matchesPreview(batch, report)) {
    return <Pending error="批次明细与本次预检不符，请刷新或从全部批次核对。" reload={result.reload} />;
  }
  return (
    <>
      <BatchInfo batch={batch} />
      <ol className="divide-y border-t">
        {batch.rows.map((row) => (
          <li key={row.line} className="space-y-2 py-3">
            <h3 className="font-medium wrap-anywhere text-(--series-primary)">
              第 {row.line} 行 · {row.id} · V{row.version}
            </h3>
            <RegisterFields row={row} />
          </li>
        ))}
      </ol>
    </>
  );
}

export function RegisterBatches({
  initialId,
  report,
  close,
  onCloseAutoFocus,
}: {
  initialId?: string;
  report?: Preview;
  close: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { station } = useStation();
  const { id, select, back, restoreRow, backRef } = useRegisterDetail(initialId);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={focusDirectoryTitle}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>{id ? "导入明细" : "导入记录"}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {id ? "批次写入时的资料" : "已接入设备"}
          </DialogDescription>
        </DialogHeader>
        {id ? (
          <>
            <Button ref={backRef} size="sm" variant="outline" className="justify-self-start" onClick={back}>
              <ArrowLeft />
              全部批次
            </Button>
            <BatchDetail id={id} report={id === initialId ? report : undefined} />
          </>
        ) : (
          <BatchList select={select} restoreRow={restoreRow} />
        )}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
