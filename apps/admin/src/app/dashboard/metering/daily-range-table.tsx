import { useState } from "react";

import { History, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { DailyDetail } from "./daily-detail";
import { TimeCells, TimeHeaders, type TimesByDate } from "./daily-times";
import { amount, flag, type Reading, type Target, type Unit } from "./metering";

export function DailyTable({
  rows,
  times,
  unit,
  open,
  refresh,
}: {
  rows: Reading[];
  times?: TimesByDate;
  unit: Unit;
  open: (target: Target) => void;
  refresh: () => void;
}) {
  const { role } = useStation();
  const [detail, setDetail] = useState<Reading | undefined>(undefined);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label={`生产日报，单位${unit}`}>
          <thead>
            <tr>
              <th>填报日期（所属日）</th>
              <TimeHeaders />
              <th className="text-right">发电量</th>
              <th className="text-right">上网电量</th>
              <th className="text-right">下网电量</th>
              <th className="text-right">综合厂用</th>
              <th>限电状态</th>
              <th className="text-right">限电量</th>
              <th className="text-right">故障损失</th>
              <th>独立日报版本</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.date}>
                <td className="font-medium">
                  <button
                    type="button"
                    className="text-(--series-primary) underline-offset-4 hover:underline"
                    aria-label={`查看 ${row.date} 生产日报`}
                    onClick={() => setDetail(row)}
                  >
                    {row.date}
                  </button>
                </td>
                <TimeCells times={times?.[row.date]} />
                <td className="text-right">
                  {amount(row.generationKwh, unit)}
                  {row.generationVersion !== null && (
                    <span className="text-muted-foreground ml-1 text-xs">V{row.generationVersion}</span>
                  )}
                </td>
                <td className="text-right font-medium">{amount(row.exportKwh, unit)}</td>
                <td className="text-right">{amount(row.importKwh, unit)}</td>
                <td className="text-right">{amount(row.auxiliaryKwh, unit)}</td>
                <td className={row.limited ? "font-medium text-(--series-primary)" : "text-muted-foreground"}>
                  {flag(row.limited)}
                </td>
                <td className="text-right">{amount(row.curtailedKwh, unit)}</td>
                <td className="text-right">{amount(row.faultLossKwh, unit)}</td>
                <td className="text-muted-foreground">{row.version === null ? "—" : `V${row.version}`}</td>
                <td className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${row.date} 生产日报详情与修订记录`}
                    onClick={() => setDetail(row)}
                  >
                    <History />
                    详情与记录
                  </Button>
                  {role === "operator" && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-(--series-primary)"
                      aria-label={row.date + (row.version === null ? " 补录日报" : " 修订日报")}
                      onClick={() =>
                        open({ kind: "daily", version: row.version, period: row.date, values: row, history: false })
                      }
                    >
                      <PencilLine />
                      {row.version === null ? "补录" : "修订"}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detail && <DailyDetail row={detail} unit={unit} close={() => setDetail(undefined)} refresh={refresh} />}
    </>
  );
}
