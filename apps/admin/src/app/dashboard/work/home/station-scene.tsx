import { type FocusEvent, type KeyboardEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { Crosshair, MapPin, Minus, Plus, X } from "lucide-react";

import { stationOptions } from "@/lib/station-options";

import { useStation } from "../../_components/scope";
import { ScreenLink } from "../../_components/screen-link";
import { amount } from "../../metering/metering";
import { belongsToSite, capacity, fieldValue, type SiteProfile } from "../../stations/profile";
import { useLocalMap, useMapPan } from "../local-map";
import { fitStationMap, type StationMap, useStationMap } from "../station-map";
import type { SiteEnergy } from "./overview";
import styles from "./overview.module.css";
import { OverviewLink } from "./overview-link";

// 画面中心仅代表当前选站，不使用地理坐标或设备位置。
function Landscape({ zoom, solar }: { zoom: number; solar: boolean }) {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      className={styles.landscape}
      viewBox="0 0 720 640"
      preserveAspectRatio="xMidYMid slice"
      style={{ transform: `scale(${zoom})` }}
    >
      <defs>
        <linearGradient id={`${id}hill`} x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#214844" />
          <stop offset=".53" stopColor="#65764f" />
          <stop offset="1" stopColor="#296658" />
        </linearGradient>
        <pattern id={`${id}land`} width="91" height="54" patternUnits="userSpaceOnUse" patternTransform="rotate(-24)">
          <path fill="#a4a755" d="M0 0H44V27H0zM47 29H91V54H47z" />
          <path fill="#295945" d="M0 29H44V54H0zM47 0H91V27H47z" />
          <path stroke="#c9cc88" d="M0 8h44m-44 9h44m5 21h42m-42 8h42" />
        </pattern>
        <pattern id={`${id}panels`} width="22" height="14" patternUnits="userSpaceOnUse">
          <path fill="#092d55" d="M0 1h21v10H0z" />
          <path stroke="#549bc7" strokeWidth=".8" d="M0 1h21v10H0zM0 6h21M7 1v10m7-10v10" />
          <path stroke="#021b32" strokeWidth="2" d="M0 12h21" />
        </pattern>
        <path id={`${id}road`} d="M-20 247Q112 184 201 312T451 382L742 249M408 690Q384 491 451 382T462 200L371 -22" />
        <path id={`${id}water`} d="M-50 445Q47 364 99 438T297 523T515 517T769 358" />
      </defs>
      <path fill={`url(#${id}hill)`} d="M0 0h720v640H0z" />
      <path fill={`url(#${id}land)`} opacity=".37" d="M0 0h720v640H0z" />
      <path
        fill="#143e38"
        opacity=".68"
        d="M0 0h720v20Q591 143 472 90T250 142T0 182zM0 525Q84 474 188 559T526 607T720 414V640H0z"
      />
      <g fill="none" strokeLinecap="round">
        {[-20, 0, 20, 40, 60, 80, 100, 120].map((offset) => (
          <path
            key={offset}
            transform={`translate(0 ${offset})`}
            stroke="#d8e898"
            opacity=".18"
            d="M-40 64Q93 142 197 58T445 0T768 -78M-40 405Q57 314 131 409T295 480T472 488T744 322"
          />
        ))}
        <use href={`#${id}water`} stroke="#99a974" strokeWidth="29" />
        <use href={`#${id}water`} stroke="#1b696f" strokeWidth="23" />
        <use href={`#${id}water`} stroke="#38959e" strokeWidth="11" />
        <use href={`#${id}road`} stroke="#615e4c" strokeWidth="12" />
        <use href={`#${id}road`} stroke="#d9ceaa" strokeWidth="8" />
        <use href={`#${id}road`} stroke="#9d9878" strokeDasharray="7 5" />
      </g>
      <g transform="rotate(-19 360 320)">
        <path fill="#708260" stroke="#ccca9f" strokeWidth="4" d="M229 211h258v154H229z" />
        <path
          fill={solar ? `url(#${id}panels)` : "#698677"}
          d="M235 216h124v72H235zM365 216h116v72H365zM235 294h83v66H235zM408 294h73v66H408z"
        />
        <path fill="#babfa7" d="M325 294h77v66h-77z" />
        <path fill="#566670" d="M331 308h49v27h-49zM381 343h18v13h-18z" />
        <path fill="#d1f0f1" d="M329 305h49v25h-49zM379 340h18v13h-18z" />
        <path fill="none" stroke="#d7caa1" strokeWidth="5" d="M360 350v59" />
      </g>
    </svg>
  );
}

const scales = [1, 1.3, 1.7, 2.2, 3];

function LocalScene({
  url,
  map,
  zoom,
  children,
}: {
  url: string;
  map?: StationMap;
  zoom: number;
  children: ReactNode;
}) {
  const viewport = useRef<HTMLElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const { events } = useMapPan(viewport, zoom > 1);
  useLayoutEffect(() => {
    const box = viewport.current;
    const surface = plane.current;
    if (!box || !surface) return;
    let point = { x: 0, y: 0 };
    const alignCard = () => {
      const x = surface.offsetLeft + point.x - box.scrollLeft;
      const y = surface.offsetTop + point.y - box.scrollTop;
      surface.style.setProperty("--screen-x", `${Math.max(0, Math.min(x, box.clientWidth))}px`);
      surface.toggleAttribute("data-below", y < box.clientHeight / 2);
    };
    const fit = () => {
      const frame = fitStationMap(map, box.clientWidth, box.clientHeight, zoom);
      point = frame;
      surface.style.width = `${frame.width}px`;
      surface.style.height = `${frame.height}px`;
      surface.style.setProperty("--pin-x", `${frame.x}px`);
      surface.style.setProperty("--pin-y", `${frame.y}px`);
      box.scrollLeft = frame.scrollLeft;
      box.scrollTop = frame.scrollTop;
      alignCard();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    box.addEventListener("scroll", alignCard);
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", alignCard);
    };
  }, [map, zoom]);
  return (
    <section ref={viewport} className={styles.viewport} aria-label="本站虚构底图" tabIndex={zoom > 1 ? 0 : -1}>
      <div ref={plane} className={styles.plane}>
        <div
          aria-hidden
          className={styles.photo}
          data-pan={zoom > 1}
          style={{ backgroundImage: `url("${url}")` }}
          {...events}
        />
        {children}
      </div>
    </section>
  );
}

export function StationScene({
  profile,
  energy,
  error,
}: {
  profile?: SiteProfile;
  energy?: SiteEnergy;
  error?: string;
}) {
  const { station, stations, role, month, changeNotice, update } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  const stationName = label(station);
  const scene = useRef<HTMLElement>(null);
  const { url, picker, reset, active } = useLocalMap();
  const [single, setSingle] = useState(sites.length === 1);
  const mapped = single && !active && profile?.energyType === "光伏" && belongsToSite(station, profile);
  const map = useStationMap(mapped ? station.id : undefined);
  const background = active ? url : map?.url;
  const [level, setLevel] = useState(1);
  // 演示图在原初始档完整入框，保留向下缩小一档；手选图仍从 1× 开始。
  const zoom = scales[level] / (map ? scales[1] : 1);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    setLevel(url ? 0 : 1);
  }, [url]);
  // 总览的统计范围独立于选站，仅读取同一面板内发电与设备的开关。
  useLayoutEffect(() => {
    const local = scene.current
      ?.closest(`.${styles.columns}`)
      ?.querySelector(`.${styles.column}:first-child > .${styles.switcher} button:last-child`);
    if (!local) return;
    const observer = new MutationObserver(() => {
      reset();
      setOpen(false);
      setSingle(local.getAttribute("aria-pressed") === "true");
    });
    observer.observe(local, { attributeFilter: ["aria-pressed"] });
    return () => observer.disconnect();
  }, [reset]);
  const cardId = useId();
  const marker = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    marker.current?.focus({ preventScroll: true });
  }
  const cardKeys = {
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.key === "Escape") close();
    },
    onBlur(event: FocusEvent<HTMLElement>) {
      if (!marker.current?.parentElement?.contains(event.relatedTarget)) setOpen(false);
    },
  };
  function reading(kwh?: number | null) {
    if (kwh === undefined) return error ? "未取得" : "读取中…";
    return kwh === null ? "尚未上报" : `${amount(kwh, "kWh")} kWh`;
  }
  const pin = (
    <div
      className={styles.pin}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") setOpen(false);
      }}
    >
      <button
        type="button"
        {...cardKeys}
        ref={marker}
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        aria-label={`查看${stationName}信息`}
        className={styles.marker}
        onClick={() => setOpen(true)}
      >
        <MapPin />
        <span>{stationName}</span>
      </button>
      {open && (
        <div className={styles.card} id={cardId}>
          <h4>
            {stationName}
            <button type="button" aria-label="收起站点信息" {...cardKeys} onClick={close}>
              <X />
            </button>
          </h4>
          <dl>
            <div>
              <dt>装机容量</dt>
              <dd>{capacity(station.capacityMW)} MW</dd>
            </div>
            <div>
              <dt>电压等级</dt>
              <dd>{profile ? fieldValue(profile, "voltageLevel") : "未提供"}</dd>
            </div>
            <div>
              <dt>{month} 发电量</dt>
              <dd>{reading(energy?.monthly.actualKwh)}</dd>
            </div>
            <div>
              <dt>{month.slice(0, 4)} 年发电量</dt>
              <dd>{reading(energy?.annual.actualKwh)}</dd>
            </div>
          </dl>
          <OverviewLink {...cardKeys} view="operations" />
        </div>
      )}
    </div>
  );
  return (
    <section ref={scene} className={styles.scene} data-local={Boolean(background)} aria-label="授权站点定位">
      {!background && <Landscape zoom={scales[level]} solar={profile?.energyType === "光伏"} />}
      <div className={styles.pick}>
        <select
          aria-label="定位授权站点"
          title={changeNotice ?? stationName}
          value={station.id}
          disabled={Boolean(changeNotice)}
          onChange={(event) => {
            const stationId = event.target.value;
            if (selectable(stationId)) update({ stationId });
          }}
        >
          {sites.map((site) => (
            <option key={site.id} value={site.id}>
              {label(site)}
            </option>
          ))}
        </select>
        <div className={styles.zoom}>
          <button
            type="button"
            aria-label="放大场景"
            title="放大场景"
            disabled={level === scales.length - 1}
            onClick={() => setLevel(level + 1)}
          >
            <Plus />
          </button>
          <button type="button" aria-label="恢复场景比例" title="恢复场景比例" onClick={() => setLevel(url ? 0 : 1)}>
            <Crosshair />
          </button>
          <button
            type="button"
            aria-label="缩小场景"
            title="缩小场景"
            disabled={!level}
            onClick={() => setLevel(level - 1)}
          >
            <Minus />
          </button>
        </div>
      </div>
      {background ? (
        <LocalScene key={background} url={background} map={map} zoom={zoom}>
          {pin}
        </LocalScene>
      ) : (
        pin
      )}
      <div className={styles.caption}>
        <span>
          {map && "虚构图 · 未配准"}
          {url && "本机临时底图 · 未配准"}
          {!background && "虚构示意 · 非实景"}　{scales[level]}×
        </span>
        <ScreenLink role={role} site={station} month={month} />
        <div className={styles.layers}>{picker}</div>
      </div>
    </section>
  );
}
