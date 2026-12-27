import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { roles } from "@/lib/power";

import { type Defect, type Detail, levels, powerText, timeText } from "./defects";
import { StatusLabel } from "./fields";

export function WorkSummary({
  item,
  stationName,
  history,
}: {
  item: Defect;
  stationName: string;
  history?: Detail["history"];
}) {
  const fields = [
    ["电站名称", stationName],
    ["设备", item.deviceName],
    ["缺陷位置", item.location],
    ["设备类型", item.deviceType],
    ["故障类别", item.categoryName],
    ["缺陷级别", levels[item.level]],
    ["发现人", item.discoveredBy],
    ["发现时间", timeText(item.discoveredAt)],
    ["恢复时间", timeText(item.recoveredAt)],
    ["是否部门监督", null],
    ["影响发电功率（kW）", powerText(item.affectedPowerKw)],
  ];
  const events = history?.filter((event) => event.action === "start" || event.action === "progress") ?? [];
  return (
    <div className="space-y-4 border-b p-4 text-sm @xl:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="panel-title border-l-2 border-(--series-primary) pl-2">缺陷故障详情</h2>
        <span className="text-muted-foreground text-xs wrap-anywhere select-all">
          #{item.id} · V{item.version}
        </span>
      </div>
      <dl className="grid gap-x-5 gap-y-4 tabular-nums @lg:grid-cols-2 @3xl:grid-cols-3">
        <div className="col-span-full flex flex-wrap gap-2">
          <dt className="text-muted-foreground">缺陷故障描述</dt>
          <dd className="min-w-0 flex-1 basis-48 wrap-anywhere whitespace-pre-wrap">{item.description}</dd>
        </div>
        {fields.map(([label, value]) => (
          <div key={label} className="flex flex-wrap gap-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{value || "—"}</dd>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <dt className="text-muted-foreground">状态</dt>
          <dd>
            <StatusLabel status={item.status} />
          </dd>
        </div>
      </dl>
      <p className="text-muted-foreground text-xs">
        时间均为东八区。“—”表示未提供。报缺时间 {timeText(item.reportedAt)} · 损失电量{" "}
        {item.lostKwh == null ? "未填" : `${item.lostKwh} kWh`}
      </p>
      <Tabs defaultValue="first">
        <TabsList variant="line" aria-label="处理步骤">
          <TabsTrigger value="first">第一步</TabsTrigger>
          <TabsTrigger value="second" disabled title="暂未开放">
            第二步
          </TabsTrigger>
        </TabsList>
        <TabsContent value="first" className="space-y-3 border-t pt-3">
          <h3 className="w-fit rounded-md border px-3 py-1.5 font-medium text-(--series-primary)">消缺中</h3>
          <p className="text-muted-foreground text-xs">以下列出开始处理和进展记录，当前工单状态见上方。</p>
          <dl className="space-y-3">
            <div className="flex gap-2">
              <dt className="text-muted-foreground shrink-0">安全措施</dt>
              <dd className="wrap-anywhere whitespace-pre-wrap">
                {item.safetyMeasures && <span className="text-muted-foreground mr-2 text-xs">报缺时登记</span>}
                {item.safetyMeasures ?? "—"}
              </dd>
            </div>
            <div className="flex gap-2">
              <dt className="text-muted-foreground">附件</dt>
              <dd>{events.some((event) => event.photos?.length) ? "进展附图见处理时间线" : "—"}</dd>
            </div>
            {(events.length ? events : [null]).map((event) => (
              <div key={event?.version ?? "empty"} className="grid gap-3 @xl:grid-cols-2">
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">操作人</dt>
                  <dd>—{event && `（${roles[event.role].name}岗位 · V${event.version}）`}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">操作时间</dt>
                  <dd>{event ? timeText(event.at) : "—"}</dd>
                </div>
                {event?.note && (
                  <div className="col-span-full flex gap-2">
                    <dt className="text-muted-foreground shrink-0">处理进展</dt>
                    <dd className="wrap-anywhere whitespace-pre-wrap">{event.note}</dd>
                  </div>
                )}
              </div>
            ))}
          </dl>
        </TabsContent>
      </Tabs>
    </div>
  );
}
