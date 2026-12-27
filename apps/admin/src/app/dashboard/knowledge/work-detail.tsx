import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { Timeline } from "../defects/defect-detail";
import { type Detail, detailPath, levels, powerText, statuses } from "../defects/defects";
import { departmentMarkText } from "../defects/historical-result";
import { type KnowledgeCase, recorded, ShareHistory, sourceLabel, Timing } from "./case-info";
import { finalSubmission, hasOriginal, matchesCase, samePublication } from "./case-source";
import { type WorkRow, workStatus } from "./work-data";

type Props = {
  row: WorkRow;
  allowOriginal: boolean;
  close: () => void;
  refresh: () => void;
};

export function WorkDetail({ row, allowOriginal, close, refresh }: Props) {
  const { role, station } = useStation();
  const item = "source" in row ? row : undefined;
  const current = useResource<KnowledgeCase>(
    role,
    item ? stationPath(station.id, `knowledge/shares/${encodeURIComponent(item.id)}`) : null,
  );
  const data = current.data;
  const verified =
    item &&
    data &&
    matchesCase(data, station.id, item.id, true) &&
    data.source === item.source &&
    data.deviceId === item.deviceId &&
    data.version === item.version &&
    data.shared === item.shared &&
    (!hasOriginal(item) || samePublication(item, data, station.id, true));
  const loadOrder = allowOriginal && (!item || (verified && hasOriginal(item)));
  const original = useResource<Detail>(role, loadOrder ? detailPath(station.id, row.id) : null);
  const order = original.data;
  const matches =
    loadOrder &&
    order &&
    row.stationId === station.id &&
    ("source" in row
      ? !!finalSubmission(row, order)
      : order.id === row.id &&
        order.stationId === station.id &&
        order.version === row.version &&
        order.deviceId === row.deviceId &&
        order.status === row.status);
  const verifiedOrder = matches ? order : undefined;
  const detail = verified ? data : verifiedOrder;
  return (
    <section className="panel min-w-0 space-y-5 p-4 @xl:p-6">
      <h2 className="panel-title">缺陷故障详情</h2>
      {item && !data && <Pending {...current} />}
      {loadOrder && !order && <Pending {...original} />}
      {((!!data && !verified) || (!!order && !matches) || (!item && !allowOriginal)) && (
        <Pending error="当前来源与列表不一致，请刷新列表后重新选择。" reload={refresh} />
      )}
      {detail && <DefectFields row={detail} order={verifiedOrder} stationName={station.name} />}
      {detail && "source" in detail && <ShareHistory id={detail.id} />}
      <div className="flex justify-end">
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
      </div>
    </section>
  );
}

export function DefectFields({ row, order, stationName }: { row: WorkRow; order?: Detail; stationName: string }) {
  const status = workStatus(row);
  const processing = order?.history.filter(
    (event) => event.action === "start" || event.action === "progress" || event.action === "submit",
  );
  const last = processing?.at(-1);
  const fields = [
    ["电站名称", stationName],
    ["设备", row.deviceName],
    ["缺陷位置", row.location],
    ["设备类型", row.deviceType],
    ["故障类别", row.categoryName],
    ["缺陷级别", order && levels[order.level]],
    ["发现人", order?.discoveredBy, ""],
    ["发现时间", recorded(row.discoveredAt, "未提供")],
    ["恢复时间", recorded(row.recoveredAt, "未提供")],
    ["部门标记（原单）", departmentMarkText(order?.history)],
    ["影响发电功率（kW）", order?.affectedPowerKw == null ? null : powerText(order.affectedPowerKw), ""],
    ["状态", status === "example" ? "独立案例" : statuses[status]],
  ];
  return (
    <>
      <p className="text-muted-foreground text-xs wrap-anywhere">
        来源 · {"source" in row ? sourceLabel(row) : `本站缺陷工单 V${row.version}`} · {row.id}
      </p>
      <dl className="bg-border grid gap-px overflow-hidden rounded-md border text-sm wrap-anywhere @xl:grid-cols-2 @4xl:grid-cols-3">
        <div className="bg-card col-span-full space-y-1 p-3">
          <dt className="text-muted-foreground">缺陷故障描述</dt>
          <dd className="whitespace-pre-wrap">{row.description || "未提供"}</dd>
        </div>
        {fields.map(([name, value, missing = "未提供"]) => (
          <div key={name} className="bg-card space-y-1 p-3">
            <dt className="text-muted-foreground">{name}</dt>
            <dd>{value || missing}</dd>
          </div>
        ))}
      </dl>
      {row.result && <p className="text-sm wrap-anywhere whitespace-pre-wrap">处理结果 · {row.result}</p>}
      {"source" in row && (
        <div className="text-sm">
          <Timing row={row} />
        </div>
      )}
      {order && (
        <Tabs defaultValue="process" className="gap-4">
          <TabsList variant="line">
            <TabsTrigger value="process">第一步</TabsTrigger>
            <TabsTrigger value="review">第二步</TabsTrigger>
          </TabsList>
          <TabsContent value="process" className="space-y-3">
            <h3 className="text-sm font-semibold">
              {status === "reported" || status === "returned" ? "消缺中" : "消缺记录"}
            </h3>
            <dl className="grid gap-2 text-sm @xl:grid-cols-2">
              <div className="col-span-full flex gap-3">
                <dt className="text-muted-foreground shrink-0">安全措施</dt>
                <dd className="min-w-0 wrap-anywhere whitespace-pre-wrap">
                  {order.safetyMeasures && <span className="text-muted-foreground mr-2 text-xs">报缺时登记</span>}
                  {order.safetyMeasures}
                </dd>
              </div>
              <div className="flex gap-3">
                <dt className="text-muted-foreground">附件</dt>
                <dd>{processing?.some((event) => event.photos?.length) ? "见下方原单节点" : "未提供"}</dd>
              </div>
              <div className="flex gap-3">
                <dt className="text-muted-foreground">操作人</dt>
                <dd />
              </div>
              <div className="flex flex-wrap gap-3">
                <dt className="text-muted-foreground">操作时间</dt>
                <dd>{recorded(last?.at)}</dd>
              </div>
            </dl>
            <p className="text-muted-foreground text-xs">
              操作时间取最近一次开始、进展或提交记录，角色与附件按原单节点展示。
            </p>
            <Timeline defectId={order.id} history={order.history} />
          </TabsContent>
          <TabsContent value="review" className="space-y-3">
            <h3 className="text-sm font-semibold">原单审核记录</h3>
            <Timeline
              defectId={order.id}
              history={order.history.filter((event) => event.action === "return" || event.action === "archive")}
            />
          </TabsContent>
        </Tabs>
      )}
    </>
  );
}
