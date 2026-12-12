import { CurrentDuration } from "../defects/current-duration";
import { type Defect, elapsedText, timeText } from "../defects/defects";
import { instant } from "../defects/elapsed";
import { reportedDay, savedText } from "./records";

export function DefectAttributes({ item }: { item: Defect }) {
  return (
    <div className="space-y-1 text-xs leading-5 whitespace-pre-wrap">
      <p>
        <span className="text-muted-foreground">缺陷类别 </span>
        {savedText(item.categoryName) ?? "未记录"}
      </p>
      <p>
        <span className="text-muted-foreground">缺陷位置 </span>
        {savedText(item.location) ?? "未填写"}
      </p>
    </div>
  );
}

export function DefectTimes({ item, detail = false }: { item: Defect; detail?: boolean }) {
  const dayOnly = instant(item.reportedAt) === null && reportedDay(item.reportedAt);
  return (
    <div className="space-y-1 text-xs leading-5 whitespace-normal tabular-nums">
      <dl className="[&_dt]:text-muted-foreground grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt>发现时间</dt>
        <dd>{timeText(item.discoveredAt)}</dd>
        <dt>报缺时间</dt>
        <dd>
          {dayOnly && `${dayOnly} · `}
          {timeText(item.reportedAt)}
        </dd>
        <dt>本次恢复时刻</dt>
        <dd>{timeText(item.recoveredAt)}</dd>
        <dt>发现至记录恢复</dt>
        <dd className="font-medium">{elapsedText(item.recoverySeconds)}</dd>
      </dl>
      <CurrentDuration item={item} detail={detail} />
    </div>
  );
}
