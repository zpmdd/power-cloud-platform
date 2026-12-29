import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { roles } from "@/lib/power";

import { OrderCategoryReference } from "./category-dialog";
import { FaultHours } from "./current-duration";
import { DefectPhotos } from "./defect-photos";
import { ReviewRecords } from "./defect-timeline";
import { type Defect, type OrderDetail as Detail, levels, powerText, timeText } from "./defects";
import { StatusLabel } from "./fields";
import { departmentMarkText } from "./historical-result";

function StepRecord({
  defectId,
  event,
  label,
}: {
  defectId: string;
  event?: Detail["history"][number];
  label: string;
}) {
  const source = event ? `${label} V${event.version}` : "";
  const photos = event?.action === "progress" || event?.action === "submit" ? event.photos : undefined;
  return (
    <dl aria-label={source || undefined} className="grid gap-3 border-t pt-3 @xl:grid-cols-2">
      <div className="col-span-full flex gap-2">
        <dt className="text-muted-foreground shrink-0">附件</dt>
        <dd className="min-w-0 flex-1">
          {source && <span className="mr-2 font-medium">{source}</span>}
          {photos?.length ? <DefectPhotos defectId={defectId} photos={photos} origin={source} /> : "未提供"}
        </dd>
      </div>
      <div className="flex gap-2">
        <dt className="text-muted-foreground">操作人</dt>
        <dd>姓名未提供{event && `（${roles[event.role].name}岗位）`}</dd>
      </div>
      <div className="flex gap-2">
        <dt className="text-muted-foreground">操作时间</dt>
        <dd>{event ? timeText(event.at) : "—"}</dd>
      </div>
      {event?.note && event.action !== "submit" && (
        <div className="col-span-full flex gap-2">
          <dt className="text-muted-foreground shrink-0">处理进展</dt>
          <dd className="wrap-anywhere whitespace-pre-wrap">{event.note}</dd>
        </div>
      )}
    </dl>
  );
}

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
    ["部门标记（原单）", departmentMarkText(history)],
    ["影响发电功率（kW）", powerText(item.affectedPowerKw)],
  ];
  const events = history?.filter((event) => event.action === "start" || event.action === "progress") ?? [];
  const submissions = history?.filter((event) => event.action === "submit") ?? [];
  return (
    <div className="space-y-4 border-b p-4 text-sm @xl:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="panel-title border-l-2 border-(--series-primary) pl-2">缺陷故障详情</h2>
        <span className="text-muted-foreground text-xs wrap-anywhere select-all">
          #{item.id} · V{item.version}
        </span>
      </div>
      <dl className="grid gap-x-5 gap-y-3 border-y py-3 text-[length:var(--work-body)] tabular-nums @[500px]:grid-cols-2 @[850px]:grid-cols-3">
        <div className="col-span-full flex flex-wrap gap-2">
          <dt className="text-muted-foreground">缺陷故障描述</dt>
          <dd className="min-w-0 flex-1 basis-48 wrap-anywhere whitespace-pre-wrap">{item.description}</dd>
        </div>
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0 space-y-1">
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
        <div className="flex flex-wrap gap-2">
          <dt className="text-muted-foreground">故障时长（h）</dt>
          <dd>
            <FaultHours item={item} />
            <span className="sr-only">按发现至本次记录恢复计算</span>
          </dd>
        </div>
      </dl>
      <OrderCategoryReference item={item} canReadHistory={!!history} />
      <p className="text-muted-foreground text-[length:var(--work-note)]">
        报缺时间（东八区） {timeText(item.reportedAt)} · 损失电量{" "}
        {item.lostKwh == null ? "未填" : `${item.lostKwh} kWh`}
      </p>
      <Tabs defaultValue="first">
        <TabsList variant="line" aria-label="处理步骤">
          <TabsTrigger value="first">第一步</TabsTrigger>
          <TabsTrigger value="second">第二步</TabsTrigger>
        </TabsList>
        <TabsContent value="first" className="space-y-3 border-t pt-3">
          <h3 className="font-semibold">
            {item.status === "reported" || item.status === "returned" ? "消缺中" : "消缺记录"}
          </h3>
          <dl className="space-y-3">
            <div className="flex gap-2">
              <dt className="text-muted-foreground shrink-0">安全措施</dt>
              <dd className="wrap-anywhere whitespace-pre-wrap">
                {item.safetyMeasures && <span className="text-muted-foreground mr-2 text-xs">报缺时登记</span>}
                {item.safetyMeasures ?? "—"}
              </dd>
            </div>
          </dl>
          {events.length === 0 && <StepRecord defectId={item.id} label="" />}
          {events.map((event) => (
            <StepRecord
              key={event.version}
              defectId={item.id}
              event={event}
              label={event.action === "start" ? "开始处理" : "处理进展"}
            />
          ))}
        </TabsContent>
        <TabsContent value="second" className="space-y-3 border-t pt-3">
          <ReviewRecords defectId={item.id} history={history} />
        </TabsContent>
      </Tabs>
      {submissions.length > 0 && (
        <section className="space-y-3 border-t pt-3">
          <h3 className="font-medium">提交审核附件</h3>
          {submissions.map((event, index) => (
            <StepRecord
              key={event.version}
              defectId={item.id}
              event={event}
              label={index === 0 ? "提交审核" : "重新提交"}
            />
          ))}
        </section>
      )}
    </div>
  );
}
