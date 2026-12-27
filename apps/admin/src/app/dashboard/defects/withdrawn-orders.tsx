import { useState } from "react";

import { History } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import { type Defect, detailPath, type OrderDetail, queryFor, timeText } from "./defects";
import { WithdrawnRecord } from "./withdrawal-record";

function Original({ row }: { row: Defect }) {
  const { station, role, actorId } = useStation();
  const detail = useResource<OrderDetail>(role, detailPath(station.id, row.id), actorId);
  const item = detail.data;
  if (!item) return <Pending {...detail} />;
  if (item.stationId !== station.id || item.id !== row.id || item.version !== row.version || !item.withdrawal) {
    return <Pending error="原单与撤回记录不符，请重新核对。" reload={detail.reload} />;
  }
  return <WithdrawnRecord item={item} />;
}

// 来源单未在有效清单命中时，只认本站撤回清单中唯一匹配的完整单号。
export function WithdrawnOrders({ sourceId }: { sourceId?: string }) {
  const { station, role, actorId } = useStation();
  const [input, setInput] = useState("");
  const [selected, select] = useState<Defect>();
  const id = input.trim().replace(/^#/, "");
  const path = stationPath(station.id, "defects/withdrawn");
  const search = useResource<Defect[]>(role, sourceId ? path + queryFor({ id: sourceId }) : path, actorId);
  const rows = search.data;
  const results = Array.isArray(rows) ? rows.filter((row) => !id || row.id === id) : [];
  const { visible, first, pager } = useTableRows(results, {});
  if (
    rows &&
    (!Array.isArray(rows) ||
      (sourceId && rows.length > 1) ||
      rows.some(
        (item) =>
          item.stationId !== station.id ||
          !item.id ||
          (sourceId && item.id !== sourceId) ||
          !item.withdrawal ||
          item.withdrawal.version !== item.version,
      ))
  ) {
    return <Pending error="已撤回记录与本站、单号或版本不符，请重新加载。" reload={search.reload} />;
  }
  if (search.errorStatus === 404)
    return <p className="text-muted-foreground text-sm">当前服务未提供已撤回原单查询。</p>;
  if (sourceId !== undefined) {
    if (!rows) return <Pending {...search} />;
    return rows.length === 1 && sourceId ? (
      <section className="panel space-y-3 p-4">
        <h2 className="panel-title">本站已撤回原单 · {station.name}</h2>
        <Original row={rows[0]} />
      </section>
    ) : null;
  }
  if (selected)
    return (
      <>
        <Button variant="outline" size="sm" onClick={() => select(undefined)}>
          返回已撤回清单
        </Button>
        <Original row={selected} />
      </>
    );
  return (
    <>
      <Input
        type="search"
        aria-label="已撤回原单完整单号"
        placeholder="按完整单号查询，可带 #"
        value={input}
        onChange={(event) => {
          setInput(event.target.value);
          first();
        }}
      />
      {!rows && <Pending {...search} />}
      {rows && !results.length && <Empty>{id ? "未找到该单号的撤回记录。" : "本站暂无已撤回原单。"}</Empty>}
      {visible.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 border-b pb-3 text-sm">
          <div className="min-w-0 flex-1 basis-56 wrap-anywhere">
            <p>
              {row.deviceName} · #{row.id} · V{row.version}
            </p>
            <p className="text-muted-foreground text-xs">
              报缺 {timeText(row.reportedAt)} · 已撤回 {timeText(row.withdrawal?.at)}
            </p>
          </div>
          <Button variant="outline" size="sm" aria-label={`查看已撤回原单 ${row.id}`} onClick={() => select(row)}>
            查看原单及履历
          </Button>
        </div>
      ))}
      {results.length > 0 && pager}
    </>
  );
}

export function WithdrawnDialog({ stationName }: { stationName: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <History />
          已撤回原单
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>已撤回原单</DialogTitle>
          <DialogDescription className="wrap-anywhere whitespace-pre-wrap">
            {stationName} · 本站全部撤回记录，独立查询，只读 · 东八区
          </DialogDescription>
        </DialogHeader>
        <WithdrawnOrders />
      </DialogContent>
    </Dialog>
  );
}
