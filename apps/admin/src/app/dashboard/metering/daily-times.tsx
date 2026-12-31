import type { ReactNode } from "react";

import { ReportBasis } from "../reports/energy-chart";

export function DailyBasis({ children }: { children?: ReactNode }) {
  return (
    <ReportBasis label="日报口径">
      <p>按东八区所属日查询和导出。发电与独立电量分别记录填报、修订时刻，未记录的时刻在详情中显示为 —，导出留空。</p>
      <p>缺报为 —，实报零值保留。两份日报都未报的日期不列出，限电状态以填报值为准。</p>
      {children}
    </ReportBasis>
  );
}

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
    <td className="min-w-[12em] whitespace-normal tabular-nums">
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
