import { statisticsCsv } from "../reports/production-statistics";
import type { Defect } from "./defects";
import { localTimeText } from "./elapsed";

export type Dates = { startDate: string; endDate: string };
type RecordTime = Pick<Defect, "reportedAt" | "status" | "archivedAt" | "elapsedSeconds">;

export const periodHeaders = [
  "期内新增缺陷",
  "期内逾期完成",
  "期内合格",
  "期内未完成",
  "消缺合格率（%）",
  "消缺完成率（%）",
];
export const periodRule =
  "本地演示口径（东八区）· 期内报缺计新增，归档与报缺同月且不晚于截止日（含）才计完成。其余计未完成，完成率为完成数除以新增数。";
export const pendingRule = "工单时限和合格判据待确认，逾期完成、合格数及合格率留空。";

export function periodCounts(items: RecordTime[], { startDate, endDate }: Dates) {
  let added = 0;
  let completed = 0;
  let unconfirmed = 0;
  for (const item of items) {
    const reported = localTimeText(item.reportedAt);
    if (!reported) continue;
    const day = reported.slice(0, 10);
    if (day < startDate || (endDate && day > endDate)) continue;
    added++;
    if (!endDate || item.status !== "archived") continue;
    const archived = localTimeText(item.archivedAt);
    // 当前服务在归档时间早于报缺时间（含微秒）时返回空耗时。旧服务可以不带耗时字段。
    if (!archived || archived < reported || item.elapsedSeconds === null) {
      unconfirmed++;
      continue;
    }
    if (archived.slice(0, 7) === day.slice(0, 7) && archived.slice(0, 10) <= endDate) completed++;
  }
  return {
    added,
    completed: endDate ? completed : null,
    unfinished: endDate ? added - completed : null,
    rate: endDate && added ? ((completed * 100) / added).toFixed(2) : null,
    unconfirmed,
  };
}

export type PeriodCounts = ReturnType<typeof periodCounts>;

export function periodCells(counts: PeriodCounts) {
  return [counts.added, null, null, counts.unfinished, null, counts.rate];
}

export function periodCsv(
  site: { id: string; name: string; approvedMW: number | null },
  dates: Dates,
  counts: PeriodCounts,
) {
  const period = `${dates.startDate || "不限起日"} 至 ${dates.endDate}`;
  return statisticsCsv(
    period,
    {
      headers: ["电站编号", "电站名称", "核定容量（MW）", ...periodHeaders, "期内完成（条）", "归档时间待核（条）"],
      lines: [
        {
          key: site.id,
          cells: [site.id, site.name, site.approvedMW, ...periodCells(counts), counts.completed, counts.unconfirmed],
        },
      ],
    },
    periodRule + pendingRule,
  );
}
