"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  BatteryCharging,
  Boxes,
  Cable,
  CircuitBoard,
  Factory,
  LayoutGrid,
  Maximize,
  Minimize,
  RefreshCw,
  Sun,
  UtilityPole,
  Wind,
  Zap,
} from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { number, type Role, type Station, timestamp } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { chartModel } from "../_components/statistics-chart-model";
import type { Stats as AssetStats } from "../assets/assets";
import type { Stats as DefectStats } from "../defects/defects";
import { amount } from "../metering/metering";
import { useStationBatch } from "../reports/owner-report";
import { daysInMonth } from "../reports/report";
import type { SiteProfile } from "../stations/profile";
import { authorizedProfile } from "../stations/trial-station";
import { Contribution, Tasks } from "./home/activity";
import { useGeneration } from "./home/generation";
import {
  capacityMix,
  equipment,
  equipmentTotals,
  generationMix,
  gigawatts,
  moduleSummary,
  monthQualification,
  type SiteEnergy,
  sources,
} from "./home/overview";
import styles from "./home/overview.module.css";
import { OverviewLink } from "./home/overview-link";
import { StationScene } from "./home/station-scene";

const icons = { 风电: Wind, 光伏: Sun, 储能: BatteryCharging, 其他: LayoutGrid, 未分类: Zap };
const equipmentTypes = [
  ["主变", UtilityPole, "台"],
  ["箱变", Boxes, "台"],
  ["逆变器", CircuitBoard, "台"],
  ["组件", Sun, "块"],
  ["风机", Wind, "台"],
  ["SVG", Cable, "套"],
] as const;

function Clock() {
  const [time, setTime] = useState("");
  useEffect(() => {
    const tick = () => setTime(timestamp(new Date().toISOString()));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <span title="当前时间（东八区）">{time}</span>;
}

function Generation({
  month,
  rows,
  error,
  showReportScope,
}: {
  month: string;
  rows?: SiteEnergy[];
  error?: string;
  showReportScope: boolean;
}) {
  const yearly = month.length === 4;
  const days = yearly ? 365 + Number(daysInMonth(`${month}-02`) === 29) : daysInMonth(month);
  const mix = generationMix(rows ?? [], yearly ? "annual" : "monthly");
  const count = rows?.length ?? 0;
  const scale = chartModel(
    mix.sources.map(({ name, actualKwh }) => ({ label: name, values: [actualKwh] })),
    ["发电量"],
  );
  return (
    <section className={styles.panel}>
      <h3>
        <OverviewLink
          view={yearly ? "generation-year" : "generation-month"}
          label={yearly ? "年发电量" : "月发电量"}
          showReportScope={showReportScope}
        />
        <small>{yearly ? `${month} 全年` : month}</small>
      </h3>
      <div className={styles.output}>
        <strong>{amount(mix.actualKwh, "万 kWh")}</strong> 万千瓦时
      </div>
      <div className={styles.split}>
        {mix.sources.map(({ name, actualKwh, count }) => {
          const Icon = icons[name];
          return (
            <div key={name} title={actualKwh == null ? undefined : `${name} · ${number(actualKwh)} kWh`}>
              <span>
                <Icon />
                {name}
              </span>
              {rows && rows.length > 1 && <small>{count} 站</small>}
              <b>{amount(actualKwh, "万 kWh")}</b>
              <span className={styles.track} aria-hidden>
                {scale && actualKwh !== null && (
                  <i data-zero={actualKwh === 0} style={{ width: `${scale.percent(actualKwh)}%` }} />
                )}
              </span>
            </div>
          );
        })}
      </div>
      <p>
        {rows ? (
          <>
            {count > 1 && `已报 ${mix.reported}/${count} 站 · `}
            {count === 1 && "本站已报 "}
            {mix.dayCount}/{days * count} {count > 1 ? "站日" : "天"}
            {mix.actualKwh === null && " · 暂无实报"}
          </>
        ) : (
          (error ?? "正在读取发电量…")
        )}
      </p>
    </section>
  );
}

async function readEquipment(site: Station, role: Role, signal: AbortSignal) {
  const data = await jsonRequest<AssetStats>(role, stationPath(site.id, "assets/stats"), signal);
  const stats = equipment(site, data);
  if (!stats) throw new ApiError("设备分类与授权站点或台账总数不符。", 0);
  return stats;
}

function Equipment({ sites, profiles }: { sites: Station[]; profiles?: SiteProfile[] }) {
  const blocks = moduleSummary(profiles);
  const { rows, error } = useStationBatch(sites, readEquipment);
  const stats = rows && equipmentTotals(rows);
  const modules = stats?.count("组件");
  return (
    <section className={styles.panel}>
      <h3>
        <OverviewLink view="asset-statistics" label="设备概况" />
        <small>{stats && `${sites.length} 站 · 接入台账 ${number(stats.total)} 条`}</small>
      </h3>
      <div className={styles.equipment}>
        {equipmentTypes.map(([label, Icon, unit]) => {
          const count = label === "组件" ? blocks.sum : stats?.count(label);
          return (
            <div key={label}>
              <Icon />
              <span>{label}</span>
              <b>
                {count == null ? "—" : number(count)} <small>{unit}</small>
              </b>
            </div>
          );
        })}
      </div>
      <p>
        {stats ? (
          <>
            {modules != null && `组件接入台账 ${number(modules)} 条 · `}
            {profiles ? `块数已登记 ${blocks.reported}/${sites.length} 站` : "组件块数未提供。"}
          </>
        ) : (
          (error ?? "正在读取设备…")
        )}
      </p>
    </section>
  );
}

function Defects() {
  const { station, role, month } = useStation();
  const { data, error } = useResource<DefectStats>(role, stationPath(station.id, `defects/stats?month=${month}`));
  const valid = data?.stationId === station.id && Number.isSafeInteger(data.total) && data.total >= 0;
  const result = valid ? monthQualification(data, month) : undefined;
  const coverage = result
    ? `同月完成 ${number(result.completed)} 条 · 已判定 ${number(result.recorded)} 条`
    : "未提供合格记录";
  return (
    <section className={styles.panel}>
      <h3>
        <OverviewLink view="defect-statistics" label="缺陷概况" />
        <small>本站 · {month} 报缺</small>
      </h3>
      <div className={styles.pair}>
        <div>
          新增缺陷
          <b>
            {valid ? number(data.total) : "—"} <small>条</small>
          </b>
        </div>
        <div>
          同月合格
          <b>
            {result?.qualified != null ? (
              <>
                {number(result.qualified)} <small>条</small>
              </>
            ) : (
              "—"
            )}
          </b>
        </div>
      </div>
      <p>{valid ? coverage : (error ?? (data ? "本站缺陷数未提供" : "正在读取缺陷…"))}</p>
    </section>
  );
}

async function readSite(site: Station, role: Role, signal: AbortSignal) {
  const profile = await jsonRequest<SiteProfile>(role, stationPath(site.id, "sites"), signal);
  if (!authorizedProfile(site, profile)) throw new ApiError("档案与授权站点不符", 0);
  return profile;
}

function StationReadings({ rows }: { rows: SiteEnergy[] }) {
  const { stations, station, month, changeNotice, update } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  return (
    <details className={styles.readings}>
      <summary>逐站实报发电量 · 万千瓦时</summary>
      <div>
        <table aria-label="授权站逐站发电量（万千瓦时）">
          <thead>
            <tr>
              <th>选择电站</th>
              <th>{month}</th>
              <th>{month.slice(0, 4)} 全年</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ stationId, monthly, annual }, i) => (
              <tr key={stationId}>
                <th scope="row">
                  <button
                    type="button"
                    aria-pressed={stationId === station.id}
                    disabled={Boolean(changeNotice) || !selectable(stationId)}
                    onClick={() => update({ stationId })}
                  >
                    {label(sites[i])}
                  </button>
                </th>
                <td>{monthly.actualKwh === null ? "未报" : amount(monthly.actualKwh, "万 kWh")}</td>
                <td>{annual.actualKwh === null ? "未报" : amount(annual.actualKwh, "万 kWh")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Capacity({
  sites,
  profiles,
  error,
  rows,
}: {
  sites: Station[];
  profiles?: SiteProfile[];
  error?: string;
  rows?: SiteEnergy[];
}) {
  const mix = profiles && capacityMix(profiles);
  const total = sites.reduce((sum, site) => sum + site.capacityMW, 0);
  return (
    <section className={styles.panel} aria-label="授权电站装机结构">
      <div className={styles.capacity}>
        <div>
          <span>
            <Factory />
            总装机
          </span>
          <b>{gigawatts(total)} GW</b>
          <small>授权 {sites.length} 站</small>
        </div>
        {sources.map((source) => {
          const Icon = icons[source];
          return (
            <div key={source}>
              <span>
                <Icon />
                {source}
              </span>
              <b>{mix ? gigawatts(mix.mw[source]) : "—"} GW</b>
              <small>{mix?.counts[source] ?? "—"} 站</small>
            </div>
          );
        })}
        <div>
          <span>
            <Zap />
            其他
          </span>
          <b>{mix?.counts.其他 ?? "—"} 站</b>
        </div>
      </div>
      {rows && rows.length > 1 && <StationReadings rows={rows} />}
      {!mix && <p>{error ?? (profiles ? "能源类型未提供，暂不拆分装机。" : "正在读取装机分类…")}</p>}
    </section>
  );
}

function Overview({ sites }: { sites: Station[] }) {
  const { station, month } = useStation();
  const year = month.slice(0, 4);
  const [all, setAll] = useState(sites.length > 1);
  const selected = useMemo(() => (all ? sites : [station]), [all, sites, station]);
  const profiles = useStationBatch(sites, readSite);
  const profile = profiles.rows?.find((item) => item.stationId === station.id);
  const power = useGeneration(all, profiles.rows, profiles.error);
  const showReportScope = sites.length > 1 && (!all || power.legacy);
  return (
    <div className={styles.columns}>
      <div className={styles.column}>
        {sites.length > 1 && (
          <div className={styles.switcher}>
            <b>发电与设备</b>
            <div>
              <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
                授权 {sites.length} 站
              </button>
              <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
                本站
              </button>
            </div>
          </div>
        )}
        {power.legacy && <p role="status">旧版服务仅提供本站发电量，设备仍按授权站统计。</p>}
        <Generation month={month} rows={power.rows} error={power.error} showReportScope={showReportScope} />
        <Generation month={year} rows={power.rows} error={power.error} showReportScope={showReportScope} />
      </div>
      <div className={styles.center}>
        <Capacity sites={sites} profiles={profiles.rows} error={profiles.error} rows={power.rows} />
        <StationScene profile={profile} energy={power.current} error={power.error} />
      </div>
      <Tasks />
      <div className={styles.secondary}>
        <Equipment
          key={all ? "all" : "station"}
          sites={selected}
          profiles={all ? profiles.rows : profiles.rows?.filter((item) => item.stationId === station.id)}
        />
        <Defects />
        <Contribution key={month} month={month} row={power.current?.monthly} error={power.error} />
      </div>
    </div>
  );
}

export default function Home() {
  const view = useBusinessView();
  const { station, stations, month, role, actorId, reload } = useStation();
  const options = useMemo(() => stationOptions(stations), [stations]);
  const board = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === board.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  async function toggle() {
    setNotice("");
    try {
      if (document.fullscreenElement === board.current) await document.exitFullscreen();
      else await board.current?.requestFullscreen();
    } catch {
      setNotice("浏览器未允许切换全屏，请检查窗口权限。");
    }
  }
  if (view && view !== "home") return null;
  const { sites, selectable } = options;
  const valid = sites.every((site) => selectable(site.id) && site.capacityMW >= 0);
  const label = full ? "退出总览全屏" : "总览全屏";
  return (
    <div className={styles.board} ref={board}>
      <header className={styles.bar}>
        <div>
          {full ? <span>{month}</span> : <MonthSelect />}
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="刷新总览"
            title="刷新总览"
            onClick={reload}
          >
            <RefreshCw />
          </Button>
        </div>
        <h1>{full ? options.label(station) : "电站总览"}</h1>
        <div>
          <Clock />
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            title={label}
            aria-label={label}
            aria-pressed={full}
            onClick={() => void toggle()}
          >
            {full ? <Minimize /> : <Maximize />}
          </Button>
        </div>
      </header>
      {notice && <p role="status">{notice}</p>}
      {valid ? (
        <Overview key={JSON.stringify([actorId, role, station.id, sites])} sites={sites} />
      ) : (
        <p role="alert">站点名称或装机信息不完整，请刷新授权清单。</p>
      )}
    </div>
  );
}
