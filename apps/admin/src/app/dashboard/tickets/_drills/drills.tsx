import { useState } from "react";

import { History, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type DeviceDetail, timestamp } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { types } from "../archive-filters";
import { DrillDialog } from "./drill-dialog";
import { DrillFilters, filterDrills, initialFilters } from "./list-filters";
import { Receipts } from "./receipts";
import { allowed, type Context, type Drill, deviceNames, type List, notice, states, validList } from "./records";

export function DrillLookup({ id, showReceipts }: { id: string; showReceipts: (id: string) => void }) {
  return (
    <button
      type="button"
      className="block max-w-full py-1 text-left wrap-anywhere whitespace-normal text-(--series-primary) hover:underline"
      title={id}
      aria-label={`回查演练记录 ${id}`}
      onClick={() => showReceipts(id)}
    >
      回查 · {id}
    </button>
  );
}

export default function Drills() {
  const { station, role, username, actorId } = useStation();
  const [receiptId, showReceipts] = useState<string | undefined>(undefined);
  const devices = useResource<DeviceDetail[]>(role, stationPath(station.id, "devices"));
  const list = useResource<List>(role, receiptId === undefined ? stationPath(station.id, "permit-drills") : null);
  const [selected, select] = useState<Drill | null>();
  const [filters, setFilters] = useState(initialFilters);
  const names = devices.data !== undefined ? deviceNames(devices.data, station.id) : undefined;
  const ctx: Context = { stationId: station.id, role, actorId: username ? actorId : null, devices: names ?? new Map() };
  const rows = names && list.data !== undefined && validList(ctx, list.data) ? list.data.items : undefined;
  const matches = rows ? filterDrills(ctx, rows, filters) : [];
  const error =
    devices.error ??
    list.error ??
    (devices.data !== undefined && !names ? "设备清单与本站不符，请重新读取。" : undefined) ??
    (names && list.data !== undefined && !rows ? "演练记录与本站设备、身份或历史版本不符，请刷新核对。" : undefined);

  function refresh() {
    select(undefined);
    devices.reload();
    list.reload();
  }

  if (receiptId !== undefined && names) {
    return (
      <Receipts
        key={JSON.stringify([station.id, role, username, actorId])}
        ctx={ctx}
        stationName={station.name}
        initialId={receiptId}
        close={() => showReceipts(undefined)}
      />
    );
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="两票流程演练"
        detail={
          <>
            {station.name} · {role === "manager" && "只读 · "}
            {rows ? list.data?.notice : notice}
            <p>不控制设备，回执单独导出，不计入档案或报表。</p>
          </>
        }
        reload={refresh}
      >
        <Button variant="outline" disabled={!names} onClick={() => showReceipts("")}>
          <History />
          流转回查
        </Button>
        {role === "operator" && (
          <Button disabled={!rows || !allowed(ctx, null).length} onClick={() => select(null)}>
            <Plus />
            填票演练
          </Button>
        )}
      </PageHeading>
      <section className="panel overflow-hidden" aria-label="本站演练记录">
        {!rows ? (
          <Pending error={error} reload={refresh} />
        ) : (
          <>
            <DrillFilters
              ctx={ctx}
              filters={filters}
              change={setFilters}
              matched={matches.length}
              total={rows.length}
            />
            {ctx.actorId === undefined && (
              <p role="status" className="px-4 pt-3 text-sm">
                未能确认账号身份，暂只可查看。请重新登录。
              </p>
            )}
            {!names?.size && <Empty>本站暂无可选设备，暂不能填票。</Empty>}
            {names?.size && !rows.length ? <Empty>本站暂无流程演练。</Empty> : null}
            {matches.length > 0 && (
              <div className="overflow-x-auto">
                <table data-ledger="" className="data-table daily-table">
                  <caption className="sr-only">本站虚构演练，按最近更新时间排列</caption>
                  <thead>
                    <tr>
                      <th>演练主题 / 设备</th>
                      <th className="hidden @xl:table-cell">票种</th>
                      <th>进度</th>
                      <th className="hidden @3xl:table-cell" aria-sort="descending">
                        更新时间
                      </th>
                      <th className="text-right">明细</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <p className="font-medium wrap-anywhere whitespace-normal">{row.title}</p>
                          <p className="text-muted-foreground text-xs wrap-anywhere whitespace-normal">
                            <span className="@xl:hidden">{types[row.type]} · </span>
                            {ctx.devices.get(row.deviceId)} · {row.deviceId}
                            <DrillLookup id={row.id} showReceipts={showReceipts} />
                          </p>
                          <p className="text-muted-foreground text-xs whitespace-normal @3xl:hidden">
                            {timestamp(row.updatedAt)}
                          </p>
                        </td>
                        <td className="hidden @xl:table-cell">{types[row.type]}</td>
                        <td>
                          {states[row.status]}
                          <p className="text-muted-foreground text-xs">V{row.version}</p>
                        </td>
                        <td className="hidden @3xl:table-cell">{timestamp(row.updatedAt)}</td>
                        <td className="text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-(--series-primary)"
                            aria-label={`${types[row.type]} · ${row.title} · ${row.id} 演练明细`}
                            onClick={() => select(row)}
                          >
                            {allowed(ctx, row).length ? "办理" : "查看"}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
      {selected !== undefined && (
        <DrillDialog
          key={selected ? `${selected.id}:${selected.version}` : "fill"}
          ctx={ctx}
          selected={selected}
          close={() => select(undefined)}
          refresh={refresh}
          saved={(row, version) => {
            toast.success(`已核对演练回执 V${version} · 当前 V${row.version} ${states[row.status]}`);
            select(row);
            list.reload();
          }}
        />
      )}
    </div>
  );
}
