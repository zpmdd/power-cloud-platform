import { lossText, Timeline } from "./defect-timeline";
import { type Defect, levels, type OrderDetail, powerText, timeText, withdrawalBefore } from "./defects";

export function OriginalReport({ item }: { item: Defect }) {
  const fields = [
    ["设备", item.deviceName],
    ["设备编号", item.deviceId],
    ["设备类型", item.deviceType],
    ["故障类别", item.categoryName],
    ["缺陷级别", levels[item.level]],
    ["缺陷位置", item.location],
    ["发现时间", timeText(item.discoveredAt)],
    ["报缺时间", timeText(item.reportedAt)],
    ["报缺时停机情况", item.shutdown ? "已停机" : "未停机"],
    ["损失电量", item.lostKwh == null ? "未填" : lossText(item.lostKwh)],
    ["发现人", item.discoveredBy],
    ["影响发电功率（kW）", powerText(item.affectedPowerKw)],
    ["审核类型（原单摘录）", item.reportReviewType],
    ["安全措施", item.safetyMeasures],
  ];
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm wrap-anywhere whitespace-pre-wrap sm:grid-cols-2">
      <div className="col-span-full">
        <dt className="text-muted-foreground">缺陷故障描述</dt>
        <dd>{item.description}</dd>
      </div>
      {fields.map(([label, value]) => (
        <div key={label} className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function WithdrawnRecord({ item }: { item: OrderDetail }) {
  const before = withdrawalBefore(item);
  if (!before) return <p role="alert">无法核对原单和撤回履历，请重新加载。</p>;
  return (
    <section className="space-y-4 text-sm wrap-anywhere">
      <div className="bg-muted space-y-1 rounded-md p-3">
        <h3 className="font-semibold">误报已撤回 · 只读</h3>
        <p className="select-all">
          #{item.id} · V{before.version} → V{item.version}
        </p>
        <p>原单及履历保留，不再办理或计入有效缺陷统计。</p>
      </div>
      <h4 className="font-medium">撤回前原单 · V{before.version}</h4>
      <OriginalReport item={before} />
      <h4 className="border-t pt-3 font-medium">全部履历（{item.history.length}） · 东八区</h4>
      <Timeline defectId={item.id} history={item.history} />
    </section>
  );
}
