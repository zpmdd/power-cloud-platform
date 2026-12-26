"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import {
  BatteryCharging,
  Boxes,
  Cable,
  CircuitBoard,
  Factory,
  Maximize,
  Minimize,
  RefreshCw,
  Sun,
  UtilityPole,
  Wind,
  Zap,
} from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { number, type Role, type Station, timestamp } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import type { Stats as AssetStats } from "../assets/assets";
import type { Stats as DefectStats } from "../defects/defects";
import { amount } from "../metering/metering";
import { useStationBatch } from "../reports/owner-report";
import { type AnnualReport, daysInMonth, generationValues, matchesAnnual, type Summary } from "../reports/report";
import type { SiteProfile } from "../stations/profile";
import { authorizedProfile } from "../stations/trial-station";
import { Contribution, Tasks } from "./home/activity";
import { capacityMix, equipment, gigawatts, sources } from "./home/overview";
import styles from "./home/overview.module.css";
import { StationScene } from "./home/station-scene";

const icons = { 风电: Wind, 光伏: Sun, 储能: BatteryCharging };
const equipmentTypes = [
  ["主变", UtilityPole, "台"],
  ["箱变", Boxes, "台"],
  ["逆变器", CircuitBoard, "台"],
  ["风机", Wind, "台"],
  ["组件", Sun, "块"],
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
  row,
  energyType,
  error,
}: {
  month: string;
  row?: Summary;
  energyType?: string;
  error?: string;
}) {
  const yearly = month.length === 4;
  const days = yearly ? 365 + Number(daysInMonth(`${month}-02`) === 29) : daysInMonth(month);
  const kwh = row && generationValues(row).actualKwh;
  const value = amount(kwh ?? null, "万 kWh");
  const source = sources.find((item) => item === energyType?.trim());
  return (
    <section className={styles.panel}>
      <h3>
        {yearly ? "年发电量" : "月发电量"}
        <small>{yearly ? `${month} 全年` : month}</small>
      </h3>
      <div className={styles.output}>
        <strong>{value}</strong> 万千瓦时
      </div>
      <div className={styles.split}>
        {sources.map((type) => {
          const Icon = icons[type];
          return (
            <div key={type}>
              <span>
                <Icon />
                {type}
              </span>
              <b>{type === source ? value : "—"}</b>
            </div>
          );
        })}
      </div>
      <p>
        {row
          ? `已报 ${row.dayCount}/${days} 天 · ${source ? "按本站类型归类" : "分项未提供"}`
          : (error ?? "正在读取发电量…")}
      </p>
    </section>
  );
}

function Equipment() {
  const { station, role } = useStation();
  const { data, error } = useResource<AssetStats>(role, stationPath(station.id, "assets/stats"));
  const stats = equipment(station, data);
  return (
    <section className={styles.panel}>
      <h3>
        设备概况<small>{stats && `共 ${number(stats.total)} 台`}</small>
      </h3>
      <div className={styles.split}>
        {equipmentTypes.map(([label, Icon, unit]) => {
          // 台账部件是通用零部件，无法据此得到光伏组件块数。
          const value = stats && label !== "组件" ? number(stats.byType[label] ?? 0) : "—";
          return (
            <div key={label}>
              <span>
                <Icon />
                {label}
              </span>
              <b>
                {value} <small>{unit}</small>
              </b>
            </div>
          );
        })}
      </div>
      <p>{stats ? "所列为主要类型 · 组件块数未提供" : (error ?? (data ? "台账分类与本站不符" : "正在读取设备…"))}</p>
    </section>
  );
}

function Defects() {
  const { station, role, month } = useStation();
  const { data, error } = useResource<DefectStats>(role, stationPath(station.id, `defects/stats?month=${month}`));
  const valid = data?.stationId === station.id && Number.isSafeInteger(data.total) && data.total >= 0;
  return (
    <section className={styles.panel}>
      <h3>
        缺陷概况<small>{month}</small>
      </h3>
      <div className={styles.pair}>
        <div>
          月新增缺陷
          <b>
            {valid ? number(data.total) : "—"} <small>条</small>
          </b>
        </div>
        <div>
          月合格<b>未核定</b>
        </div>
      </div>
      <p>{valid ? "按报缺日统计 · 合格口径待确认" : (error ?? (data ? "本站缺陷数未提供" : "正在读取缺陷…"))}</p>
    </section>
  );
}

async function readSite(site: Station, role: Role, signal: AbortSignal) {
  const profile = await jsonRequest<SiteProfile>(role, stationPath(site.id, "sites"), signal);
  if (!authorizedProfile(site, profile)) throw new Error("档案与授权站点不符");
  return profile;
}

function Capacity({ sites, profiles, error }: { sites: Station[]; profiles?: SiteProfile[]; error?: string }) {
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
      {!mix && <p>{error ?? (profiles ? "能源类型未提供，暂不拆分装机。" : "正在读取装机分类…")}</p>}
    </section>
  );
}

function Overview({ sites }: { sites: Station[] }) {
  const { station, month, role } = useStation();
  const year = month.slice(0, 4);
  const profiles = useStationBatch(sites, readSite);
  const profile = profiles.rows?.find((item) => item.stationId === station.id);
  const { data, error } = useResource<AnnualReport>(role, stationPath(station.id, `reports/annual?year=${year}`));
  const report = data && matchesAnnual(data, station.id, year) ? data : undefined;
  const monthly = report?.months[Number(month.slice(5)) - 1];
  const warning = error ?? (data && !report ? "年报与本站或所选年份不符，请刷新。" : undefined);
  return (
    <div className={styles.columns}>
      <div className={styles.column}>
        <Generation month={month} row={monthly} energyType={profile?.energyType} error={warning} />
        <Generation month={year} row={report?.total} energyType={profile?.energyType} error={warning} />
        <Equipment />
        <Defects />
      </div>
      <div className={styles.center}>
        <Capacity sites={sites} profiles={profiles.rows} error={profiles.error} />
        <StationScene profile={profile} annual={report?.total} />
      </div>
      <div className={styles.column}>
        <Tasks />
        <Contribution key={month} month={month} row={monthly} error={warning} />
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
          <button type="button" aria-label="刷新总览" title="刷新总览" onClick={reload}>
            <RefreshCw />
          </button>
        </div>
        <h2>{station.name}</h2>
        <div>
          <Clock />
          <button type="button" title={label} aria-label={label} onClick={() => void toggle()}>
            {full ? <Minimize /> : <Maximize />}
          </button>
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
