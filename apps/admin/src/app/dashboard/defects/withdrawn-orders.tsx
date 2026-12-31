import { useRef, useState } from "react";

import { History } from "lucide-react";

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

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import { type Defect, detailPath, type OrderDetail, queryFor, timeText } from "./defects";
import { WithdrawnRecord } from "./withdrawal-record";

function focusBack(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
}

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
  const returnTo = useRef<Defect | null>(null);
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
        <Original row={selected} />
        <DialogFooter showCloseButton>
          <Button
            ref={focusBack}
            variant="outline"
            onClick={() => {
              returnTo.current = selected;
              select(undefined);
            }}
          >
            返回已撤回清单
          </Button>
        </DialogFooter>
      </>
    );
  return (
    <>
      <div className="grid gap-2">
        <label className="font-medium" htmlFor="withdrawn-order-id">
          原单编号
        </label>
        <Input
          id="withdrawn-order-id"
          type="search"
          aria-label="已撤回原单完整单号"
          placeholder="完整单号，可带 #"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            first();
          }}
        />
      </div>
      {!rows && <Pending {...search} />}
      {rows && !results.length && <Empty>{id ? "未找到该单号的撤回记录。" : "本站暂无已撤回原单。"}</Empty>}
      {visible.map((row) => (
        <div key={row.id} className="flex flex-wrap items-center gap-2 border-b pb-3 text-sm">
          <div className="min-w-0 flex-1 basis-56 wrap-anywhere tabular-nums">
            <p>
              {row.deviceName} · #{row.id} · V{row.version}
            </p>
            <p className="text-muted-foreground text-sm">
              报缺 {timeText(row.reportedAt)} · 已撤回 {timeText(row.withdrawal?.at)}
            </p>
          </div>
          <Button
            ref={(button) => {
              if (button && returnTo.current === row) {
                returnTo.current = null;
                button.focus();
              }
            }}
            variant="ghost"
            size="sm"
            aria-label={`查看已撤回原单 ${row.id}`}
            onClick={() => select(row)}
          >
            查原单
          </Button>
        </div>
      ))}
      {results.length > 0 && pager}
      <DialogFooter showCloseButton />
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
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>已撤回原单</DialogTitle>
          <DialogDescription className="wrap-anywhere whitespace-pre-wrap">
            {stationName} · 只读 · 东八区
          </DialogDescription>
        </DialogHeader>
        <WithdrawnOrders />
      </DialogContent>
    </Dialog>
  );
}
