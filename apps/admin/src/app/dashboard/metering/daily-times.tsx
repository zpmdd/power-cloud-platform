export const dailyTimeNote =
  "填报日期为日报所属日，查询和导出均按所属日。发电与独立电量分别列示首次填报和最近修订，日期和时刻均为东八区，未留时刻或尚未修订时留空。";

export const timeLabels = {
  generationFirstAt: "发电日报首次填报（东八区）",
  generationRevisedAt: "发电日报最近修订（东八区）",
  independentFirstAt: "独立电量日报首次填报（东八区）",
  independentRevisedAt: "独立电量日报最近修订（东八区）",
};

export type DailyTimes = Record<keyof typeof timeLabels, string | null>;
export type TimesByDate = Record<string, DailyTimes>;

export function timeValues(times?: DailyTimes) {
  return (Object.keys(timeLabels) as (keyof DailyTimes)[]).map((key) => times?.[key] ?? "");
}

export function TimeHeaders() {
  return (
    <>
      <th>首次填报（东八区）</th>
      <th>最近修订（东八区）</th>
    </>
  );
}

function TimeCell({ generation, independent }: { generation?: string | null; independent?: string | null }) {
  return (
    <td className="text-xs whitespace-nowrap tabular-nums">
      {generation && <div>发电　{generation}</div>}
      {independent && <div>独立电量　{independent}</div>}
    </td>
  );
}

export function TimeCells({ times }: { times?: DailyTimes }) {
  return (
    <>
      <TimeCell generation={times?.generationFirstAt} independent={times?.independentFirstAt} />
      <TimeCell generation={times?.generationRevisedAt} independent={times?.independentRevisedAt} />
    </>
  );
}
