import { useId, useState } from "react";

import { Leaf } from "lucide-react";

import { Input } from "@/components/ui/input";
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
  const query = `inspections/execution?year=${year}&startMonth=1&endMonth=12&taskType=all`;
  const { data, error } = useResource<Execution>(role, stationPath(station.id, query));
  const rows = data && taskGroups(data, station.id, month, annual);
  return (
    <section className={styles.panel}>
      <div className={styles.switcher}>
        <h3>
          <OverviewLink view="execution" label="任务概况" />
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
      <p>{annual ? `${year} 年全年` : month} · 本站任务现态</p>
      {!rows && <p role="status">{error ?? (data ? "本站任务统计不完整，请刷新。" : "正在读取任务…")}</p>}
      {rows?.map(({ title, basis, total, parts }) => {
        const first = total ? (parts[0].value / total) * 100 : 0;
        const second = total ? 100 - (parts[2].value / total) * 100 : 0;
        const background = total
          ? `conic-gradient(var(--done) ${first}%, var(--active) ${first}% ${second}%, var(--review) ${second}%)`
          : "var(--line)";
        return (
          <div key={title} className={styles.task}>
            <h4>
              {title}
              <small>按{basis}</small>
            </h4>
            <div className={styles.ring} style={{ background }}>
              <strong>
                {number(total)}
                <small>总数（项）</small>
              </strong>
            </div>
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
      <p>本版按审核归档统计已完成，待填报和已退回计入执行中。待审核单列，占比以任务总数为分母。</p>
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
        社会贡献<small>虚构试算 · 未核定</small>
      </h3>
      <h4>
        <Leaf />
        二氧化碳（万吨）
      </h4>
      <p>
        本站 {month} · {row ? `已报 ${row.dayCount}/${daysInMonth(month)} 天` : (error ?? "正在读取月发电量…")}
      </p>
      {kwh == null ? (
        row && <p>当月尚未上报电量，暂不能试算。</p>
      ) : (
        <>
          <label htmlFor={id}>手填系数（kg CO₂/kWh）</label>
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
            {invalid ? (
              "请输入正数，整数和小数各最多 6 位。"
            ) : (
              <>
                <b>{result?.tenThousandTonnes ?? "—"} 万吨</b>
                <br />
                {number(kwh)} kWh × {factor || "系数"} = {result?.kg ?? "—"} kg CO₂
              </>
            )}
          </div>
          <p>仅按已报电量试算，不补算未报天数。</p>
        </>
      )}
    </section>
  );
}
