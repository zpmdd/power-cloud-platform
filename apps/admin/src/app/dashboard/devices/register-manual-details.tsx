import { useState } from "react";

import { Archive, ArrowLeft, History, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { focusDirectoryTitle } from "../organization/directory-actions";
import { useTableRows } from "../organization/list-tools";
import { type ManualRow, manualTextFields, validManualHistory, validManualList } from "./register-manual";
import { useRegisterDetail } from "./register-navigation";
import { defaults, filterDevices } from "./register-rows";

export function ManualValues({ row, nameInTitle = false }: { row: ManualRow; nameInTitle?: boolean }) {
  return (
    <dl className="space-y-2 text-sm">
      {[
        ...manualTextFields.filter(([key]) => !nameInTitle || key !== "name").map(([key, label]) => [label, row[key]]),
        ["数量", row.quantity ? `${row.quantity} 台` : ""],
        ["运行状态", row.runState],
        ...(row.runState === "停运" ? [["停运日期", row.stoppedOn ?? "未记录"]] : []),
        ...(row.retirement
          ? [
              ["退役前版本", `V${row.retirement.beforeVersion}`],
              ["退役原因", row.retirement.reason],
            ]
          : []),
      ].map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground shrink-0">{label}</dt>
          <dd className="text-right wrap-anywhere">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function revisionLabel(row: ManualRow) {
  if (row.retirement) return "退役留档";
  return row.version === 1 ? "新增" : "修订";
}

export function ManualDetails({
  row,
  edit,
  reload,
  inDialog = false,
}: {
  row: ManualRow;
  edit?: () => void;
  reload: () => void;
  inDialog?: boolean;
}) {
  const { station, role } = useStation();
  const [open, setOpen] = useState(!!row.retirement);
  const history = useResource<ManualRow[]>(
    role,
    open ? stationPath(station.id, `assets/register/manual/${row.id}/history`) : null,
  );
  const entries = history.data;
  const stale = entries !== undefined && !validManualHistory(entries, row);
  return (
    <section
      className={inDialog || row.retirement ? "space-y-4" : "panel space-y-4 p-4 text-sm"}
      aria-label="手工档案详情"
    >
      <div className="space-y-1 wrap-anywhere">
        <h3 className="font-medium">
          手工台账 · {row.retirement && "已退役 · "}V{row.version}
        </h3>
        {!inDialog && <p>{row.id}</p>}
        <p className="text-muted-foreground text-sm">
          {timestamp(row.at)} · {roles[row.role].name}
        </p>
        {row.retirement && <p className="text-muted-foreground">原编号保留，运行状态为退役前登记值。</p>}
      </div>
      <ManualValues row={row} nameInTitle={inDialog} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
          <History />
          {open ? "收起修订记录" : "修订记录"}
        </Button>
        {edit && !row.retirement && role === "operator" && (
          <Button size="sm" variant="outline" aria-haspopup="dialog" disabled={!!stale} onClick={edit}>
            <PencilLine />
            修改
          </Button>
        )}
      </div>
      {open && entries === undefined && <Pending {...history} />}
      {open && stale && <Pending error="修订记录与当前档案不一致，请刷新台账。" reload={reload} />}
      {open && entries && !stale && (
        <ol className="divide-y">
          {entries.map((entry) => (
            <li key={entry.version} className="space-y-2 py-3">
              <p className="text-sm font-medium">
                V{entry.version} · {timestamp(entry.at)} · {roles[entry.role].name} · {revisionLabel(entry)}
                {entry.version === row.version && " · 当前版"}
              </p>
              {entry.version !== row.version && <ManualValues row={entry} />}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function RetiredList() {
  const { role, station } = useStation();
  const list = useResource<ManualRow[]>(role, stationPath(station.id, "assets/register/manual/retired"));
  const [query, setQuery] = useState("");
  const { id, select, back, restoreRow, backRef } = useRegisterDetail();
  const rows = validManualList(list.data, station.id, true) ? list.data : undefined;
  const matches = filterDevices(rows ?? [], { ...defaults, query });
  const { visible, pager, first } = useTableRows(matches, {});
  if (list.data === undefined) return <Pending {...list} />;
  if (!rows) return <Pending error="退役档案与本站记录不符，请刷新核对。" reload={list.reload} />;
  const selected = rows.find((item) => item.id === id);
  if (selected) {
    return (
      <>
        <Button ref={backRef} size="sm" variant="outline" className="justify-self-start" onClick={back}>
          <ArrowLeft /> 返回退役清单
        </Button>
        <ManualDetails row={selected} reload={list.reload} />
      </>
    );
  }
  return (
    <>
      <Input
        type="search"
        aria-label="查询已退役手工档案"
        placeholder="名称、登记 ID 或内部资产编号"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          first();
        }}
      />
      {!matches.length && <Empty>{rows.length ? "没有匹配的退役档案" : "本站暂无已退役手工档案"}</Empty>}
      {visible.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 border-b pb-3 text-sm">
          <div className="min-w-0 flex-1 basis-56 wrap-anywhere">
            <p>
              {row.name} · {row.assetCode} · V{row.version}
            </p>
            <p className="text-muted-foreground text-sm">
              {row.id} · {timestamp(row.at)}
            </p>
          </div>
          <Button
            ref={restoreRow}
            value={row.id}
            size="sm"
            variant="outline"
            aria-label={`查看退役档案及各版 ${row.id}`}
            onClick={() => select(row.id)}
          >
            查看档案及各版
          </Button>
        </div>
      ))}
      {matches.length > 0 && pager}
    </>
  );
}

export function RetiredManuals() {
  const { station } = useStation();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Archive />
          已退役手工档案
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" onOpenAutoFocus={focusDirectoryTitle}>
        <DialogHeader>
          <DialogTitle tabIndex={-1}>已退役手工档案</DialogTitle>
          <DialogDescription className="wrap-anywhere">{station.name} · 只读 · 东八区时间</DialogDescription>
        </DialogHeader>
        <RetiredList />
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
