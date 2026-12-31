import { useId, useState } from "react";

import { Leaf } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";

import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { number } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { rate } from "../../metering/metering";
import { daysInMonth } from "../../reports/report";
import { carbonTrial, type EnergyReading, type Execution, taskGroups } from "./overview";
import styles from "./overview.module.css";
import { OverviewLink } from "./overview-link";

export function Tasks() {
  const { station, role, month } = useStation();
  const [annual, setAnnual] = useState(false);
  const year = month.slice(0, 4);
  const period = annual ? `${year} 年` : month;
  const query = `inspections/execution?year=${year}&startMonth=1&endMonth=12&taskType=all`;
  const { data, error } = useResource<Execution>(role, stationPath(station.id, query));
  const rows = data && taskGroups(data, station.id, month, annual);
  return (
    <section className={styles.panel}>
      <div className={styles.switcher}>
        <h3>
          <OverviewLink view="execution" label="任务概况" />
          <small>本站 {period}</small>
        </h3>
        <div>
          <button type="button" aria-pressed={!annual} onClick={() => setAnnual(false)}>
            月
          </button>
          <button type="button" aria-pressed={annual} onClick={() => setAnnual(true)}>
            年
          </button>
        </div>
      </div>
      {!rows && <p role="status">{error ?? (data ? "本站任务统计不完整，请刷新。" : "正在读取任务…")}</p>}
      {rows?.map(({ title, basis, total, parts, details, scope }) => {
        const first = total ? (parts[0].value / total) * 100 : 0;
        const second = total ? 100 - (parts[2].value / total) * 100 : 0;
        const background = total
          ? `conic-gradient(var(--done) ${first}%, var(--active) ${first}% ${second}%, var(--review) ${second}%)`
          : "var(--line)";
        return (
          <div key={title} className={styles.task}>
            <h4>
              {title}
              <small>
                {scope && "有效 · "}按{basis}
              </small>
            </h4>
            <Popover key={period}>
              <PopoverTrigger
                className={styles.ring}
                style={{ background }}
                aria-label={`${period} 本站${title}总数 ${number(total)} 项，查看状态明细`}
                title={details.map(({ label, value }) => `${label} ${number(value)} 项`).join("\n")}
              >
                <strong>
                  {number(total)}
                  <small className="underline decoration-dotted underline-offset-2">总数（项）</small>
                </strong>
              </PopoverTrigger>
              {/* 明细留在总览内，避免全屏时挂到外部文档而不可见。 */}
              <PopoverPrimitive.Content
                aria-label={`${title}状态明细`}
                side="top"
                sideOffset={6}
                collisionPadding={8}
                className="bg-popover text-popover-foreground ring-foreground/10 z-50 max-h-(--radix-popover-content-available-height) w-72 max-w-[calc(100vw-1rem)] overflow-auto overscroll-contain rounded-lg p-3 text-[length:var(--work-body)] shadow-md ring-1"
              >
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1 border-b pb-2">
                  <strong className="font-medium">本站{title}</strong>
                  <span className="text-muted-foreground tabular-nums">{period}</span>
                </div>
                {scope && <div className="mb-2">{scope}</div>}
                <ul className="space-y-1.5 tabular-nums">
                  {details.map(({ label, value }) => (
                    <li key={label} className="flex flex-wrap justify-between gap-x-2">
                      <span>{label}</span>
                      <span className="ml-auto whitespace-nowrap">{number(value)} 项</span>
                    </li>
                  ))}
                </ul>
              </PopoverPrimitive.Content>
            </Popover>
            <dl>
              {parts.map(({ label, value, color, percent }) => (
                <div key={label}>
                  <dt>
                    <i style={{ background: color }} />
                    {label}
                  </dt>
                  <dd>{number(value)} 项</dd>
                  <dd>{rate(percent)}</dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </section>
  );
}

export function Contribution({ month, row, error }: { month: string; row?: EnergyReading; error?: string }) {
  const [factor, setFactor] = useState("");
  const id = useId();
  const kwh = row?.actualKwh;
  const result = kwh == null ? undefined : carbonTrial(kwh, factor);
  const invalid = Boolean(factor) && !result;
  return (
    <section className={styles.panel}>
      <h3>
        <Leaf />
        社会贡献<small>试算 · 未核定</small>
      </h3>
      {!row || kwh == null ? (
        <p>{row ? `本站 ${month} 暂无实报` : (error ?? "正在读取月发电量…")}</p>
      ) : (
        <>
          <p>
            本站 {month} · 已报 {row.dayCount}/{daysInMonth(month)} 天
          </p>
          <label htmlFor={id}>二氧化碳系数（kg CO₂/kWh）</label>
          <div className={styles.factor}>
            <Input
              id={id}
              inputMode="decimal"
              autoComplete="off"
              maxLength={13}
              value={factor}
              onChange={(event) => setFactor(event.target.value)}
              placeholder="输入虚构系数"
              aria-invalid={invalid}
            />
            <button type="button" disabled={!factor} onClick={() => setFactor("")}>
              清除
            </button>
          </div>
          <div role="status" className={styles.trial}>
            {invalid && "请输入正数，整数和小数各最多 6 位。"}
            {!factor && <span>已报发电量 {number(kwh)} kWh</span>}
            {result && (
              <>
                <b className="block">{result.tenThousandTonnes} 万吨</b>
                {number(kwh)} kWh × {factor} = {result.kg} kg CO₂
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
