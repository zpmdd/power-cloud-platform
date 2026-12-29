"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import { ArrowRight, ChevronRight, Factory, FlaskConical, Grid2X2, Info, List, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot, localIdentity, stationPath } from "@/lib/api";
import { type Energy, number, reconcile, type Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { ExportButton, MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { ScreenLink } from "../_components/screen-link";
import { Empty, Pending } from "../_components/state";
import { findBusiness } from "../_components/workspace/business";
import { useBusinessView } from "../_components/workspace/business-view";
import { useWorkspace } from "../_components/workspace/workspace";
import type { MonthlyReport } from "../reports/report";
import {
  capacity,
  capacityError,
  defaultFilters,
  type Filters,
  matches,
  matchesStation,
  profileFacts,
  type SiteProfile,
  statusNames,
} from "./profile";
import { ProfileDialog } from "./profile-dialog";
import { StationFilters } from "./station-filters";
import { finishTableRefresh, initialTableQuery, rememberTableQuery } from "./station-refresh";
import { StationTable } from "./station-table";
import styles from "./stations.module.css";
import { authorizedProfile, trialAccess, trialStation } from "./trial-station";
import { TrialWorkbench } from "./trial-workbench";

function ProfileSummary({ profile, open }: { profile: SiteProfile; open: () => void }) {
  const facts = [
    ["项目部", profile.project],
    ["业主别名", profile.ownerAlias],
    ...profileFacts(profile),
    ["并网日期", profile.gridDate],
    ["设备数量", `${profile.deviceCount} 台`],
  ];
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className={profile.status === "active" ? "font-medium text-(--series-secondary)" : "text-muted-foreground"}
          >
            档案{statusNames[profile.status]}
          </span>
          <span className="text-muted-foreground text-xs">
            {profile.energyType} · V{profile.version}
          </span>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="text-(--series-primary)"
          onClick={open}
          aria-label={`查看${profile.name}档案详情`}
        >
          档案详情 <ChevronRight />
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        <div className="col-span-full">
          <dt className="text-muted-foreground text-xs">业主</dt>
          <dd className="mt-1 [overflow-wrap:anywhere]">{profile.owner || "未提供"}</dd>
        </div>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="mt-1 truncate tabular-nums" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function MonthlyEnergy({ energy, refresh }: { energy: Energy; refresh: () => void }) {
  const { role } = useStation();
  // 旧接口用 0 同时表示零计划和未建计划。只在二者无法区分时读取同站月报。
  let hasPlan = "hasPlan" in energy && typeof energy.hasPlan === "boolean" ? energy.hasPlan : undefined;
  if (hasPlan === undefined && energy.planKwh > 0) hasPlan = true;
  const { data: report, error } = useResource<MonthlyReport>(
    role,
    hasPlan === undefined ? stationPath(energy.stationId, `reports?month=${energy.month}`) : null,
  );
  if (
    report?.stationId === energy.stationId &&
    report.month === energy.month &&
    report.planKwh === energy.planKwh &&
    report.actualKwh === energy.actualKwh &&
    report.dayCount === energy.days.length
  ) {
    hasPlan = report.hasPlan;
  }
  const hasReadings = energy.days.length > 0;
  if (!hasReadings && hasPlan === false) return <Empty>本月暂无发电计划和生产日报</Empty>;

  const { daysInMonth, rate } = reconcile(energy);
  const completion = hasReadings && hasPlan && energy.planKwh > 0 ? rate : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <div className="text-muted-foreground text-xs">月发电量 (kWh)</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{hasReadings ? number(energy.actualKwh) : "—"}</div>
        </div>
        <div className="text-right">
          <div className="text-muted-foreground text-xs">计划完成率</div>
          <div className="mt-1 text-xl font-semibold text-(--series-primary) tabular-nums">
            {completion === null ? "—" : `${completion.toFixed(2)}%`}
          </div>
        </div>
      </div>
      <div className="space-y-2">
        {completion !== null && (
          <div className="bg-muted h-1.5 overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-(--series-primary)"
              style={{ width: `${Math.min(completion, 100)}%` }}
            />
          </div>
        )}
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
          <span>{hasReadings ? `日报已填 ${energy.days.length} / ${daysInMonth} 天` : "本月暂无生产日报"}</span>
          {hasPlan === true && <span>计划 {number(energy.planKwh)} kWh</span>}
          {hasPlan === false && <span>未建发电计划</span>}
          {hasPlan === undefined &&
            (error || report ? (
              <Button size="xs" variant="link" title={error ?? "计划与日报信息不一致"} onClick={refresh}>
                计划未确认，重新读取
              </Button>
            ) : (
              <span>正在核对计划…</span>
            ))}
        </div>
      </div>
    </div>
  );
}

function StationCard({
  site,
  filters,
  onProfile,
}: {
  site: Station;
  filters: Filters;
  onProfile: (id: string, profile?: SiteProfile) => void;
}) {
  const { role, station, month, update, mayLeave, reload: reloadStations } = useStation();
  const profile = useResource<SiteProfile>(role, stationPath(site.id, "sites"));
  const record = profile.data && authorizedProfile(site, profile.data) ? profile.data : undefined;
  const refreshProfile = trialStation(site) ? reloadStations : profile.reload;
  // 被筛掉的站点仍提供可选项，沿用卡片本次读取的档案。
  useEffect(() => onProfile(site.id, record), [onProfile, site.id, record]);
  const { data, error, reload } = useResource<Energy>(
    role,
    stationPath(site.id, `energy?month=${month}&includeGeneration=1`),
  );
  const [open, setOpen] = useState(false);
  const selected = station.id === site.id;
  const { openPage } = useWorkspace();
  function go(path: string) {
    if (!mayLeave()) return;
    update({ stationId: site.id });
    openPage(path);
  }
  const profileError =
    profile.data !== undefined && !record
      ? `${site.name}档案与授权站点不一致，请重新读取。`
      : profile.error && `${site.name}档案加载失败，${profile.error}`;
  const pending = <Pending error={profileError} reload={refreshProfile} />;
  if (!matches(site, record, filters)) return !record && matchesStation(site, filters) ? pending : null;
  if (!record && (profile.data !== undefined || trialStation(site))) return pending;
  const energy = data?.stationId === site.id && data.month === month ? data : undefined;
  const snapshot = isSnapshot(energy?.snapshot) ? energy.snapshot : undefined;
  return (
    <section className="panel @container/card flex flex-col" aria-label={site.name}>
      <div className="flex items-center gap-3 border-b p-4 @xl:px-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-(--series-primary)">
          <Factory className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="panel-title [overflow-wrap:anywhere]">{site.name}</h2>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {site.id} · 装机 {capacity(site.capacityMW)} MW
          </p>
        </div>
        {selected && (
          <span className="ml-auto shrink-0 rounded-md bg-blue-500/10 px-2 py-1 text-xs text-(--series-primary)">
            当前站点
          </span>
        )}
      </div>
      <div className="grid grow @2xl/card:grid-cols-2">
        <div className="min-w-0 border-b p-4 @xl/card:px-5 @2xl/card:border-r @2xl/card:border-b-0">
          {record ? <ProfileSummary profile={record} open={() => setOpen(true)} /> : pending}
        </div>
        <div className="min-w-0 self-center p-4 @xl/card:px-5">
          {energy ? (
            <MonthlyEnergy energy={energy} refresh={reload} />
          ) : (
            <Pending error={data ? "月报与当前站点或月份不符，请重新读取。" : error} reload={reload} />
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t p-4 @xl:px-5">
        <Button variant="outline" onClick={() => go("/dashboard/devices")}>
          查看设备 <ArrowRight />
        </Button>
        <Button variant="ghost" onClick={() => go("/dashboard/energy")}>
          月度对账
        </Button>
        <ScreenLink role={role} site={site} month={month} />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {energy && !snapshot && <span className="text-muted-foreground text-xs">无法核对月报版本，暂不能导出。</span>}
          <ExportButton site={site.id} snapshot={snapshot} disabled={!energy?.days.length} />
        </div>
      </div>
      {open && record && (
        <ProfileDialog
          key={`${role}:${record.stationId}:${record.version}`}
          profile={record}
          close={() => setOpen(false)}
          saved={(next) => {
            setOpen(false);
            if (next.trial) reloadStations();
            else profile.replace(next);
            toast.success(`${site.name}档案已保存 · V${next.version}`);
          }}
          refresh={() => {
            setOpen(false);
            refreshProfile();
          }}
        />
      )}
    </section>
  );
}

export function StationList() {
  const scope = useStation();
  const { station, stations, role, reload, mayLeave } = scope;
  const { recent } = useWorkspace();
  const view = useBusinessView();
  const business = view === "stations";
  const [cards, setCards] = useState(false);
  const table = business && !cards;
  const [query, setQuery] = useState(() => initialTableQuery(recent, scope));
  useLayoutEffect(() => finishTableRefresh(recent), [recent]);
  const [trials, setTrials] = useState<"create" | "manage" | null>(null);
  const access = trialAccess(localIdentity, station.id, role);
  const options = stationOptions(stations);
  const sites = options.sites.filter((site) => options.selectable(site.id));
  const total = sites.reduce((sum, site) => sum + site.capacityMW, 0);
  const incomplete = sites.length !== options.sites.length;

  function refresh() {
    if (!mayLeave()) return;
    if (table) rememberTableQuery(recent, scope, query);
    reload();
  }

  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div className={styles.scope}>
          <h1>{(view && findBusiness(view)?.title) ?? "站点档案"}</h1>
          {role !== "operator" && <span className={styles.readOnly}>只读</span>}
          <span>
            已授权 <strong>{options.sites.length}</strong> 站
          </span>
          <span>
            总装机 <strong>{incomplete ? "待核" : `${capacity(total)} MW`}</strong>
          </span>
          <span className={styles.range}>{table ? "列表" : "卡片"}范围为全部授权站</span>
        </div>
        <div className={styles.actions}>
          {business && (
            <Button
              variant="outline"
              onClick={() => {
                if (!mayLeave()) return;
                setTrials(null);
                setCards(!cards);
              }}
            >
              {table ? <Grid2X2 /> : <List />}
              {table ? "站点卡片" : "电站列表"}
            </Button>
          )}
          {access !== "hidden" && (
            <Button
              variant="outline"
              aria-expanded={trials === "manage"}
              onClick={() => setTrials(trials === "manage" ? null : "manage")}
            >
              <FlaskConical /> 虚构测试站{access === "edit" ? "管理" : "（只读）"}
            </Button>
          )}
          {!table && (
            <>
              <MonthSelect />
              <Button variant="outline" aria-label="刷新数据" title="刷新数据" onClick={refresh}>
                <RefreshCw />
              </Button>
            </>
          )}
        </div>
      </header>
      {incomplete && <Pending error="部分电站的编号或名称需核对，请刷新授权清单。" reload={refresh} />}
      {trials && access !== "hidden" && (
        <TrialWorkbench
          key={trials}
          editable={access === "edit"}
          closeCreate={trials === "create" ? () => setTrials(null) : undefined}
        />
      )}
      {table ? (
        <StationTable
          sites={sites}
          label={options.label}
          query={query}
          setQuery={setQuery}
          refresh={refresh}
          create={access === "edit" ? () => setTrials(trials === "create" ? null : "create") : undefined}
          creating={trials === "create"}
        />
      ) : (
        <StationCards stations={sites} />
      )}
      <p className={styles.notes}>
        <Info aria-hidden />
        <span>
          {table && "容量栏的“—”表示未提供。"}
          仅展示已授权的虚构站点。预置站档案启停不影响站点访问和月度数据。
          {!localIdentity && "停用的测试站仅在一站试验台可查。"}
        </span>
      </p>
    </div>
  );
}

function StationCards({ stations }: { stations: Station[] }) {
  const [filters, setFilters] = useState(defaultFilters);
  const [profiles, setProfiles] = useState<Record<string, SiteProfile | undefined>>({});
  const onProfile = useCallback((id: string, record?: SiteProfile) => {
    setProfiles((current) => (current[id] === record ? current : { ...current, [id]: record }));
  }, []);
  const available = stations.flatMap((site) => {
    const profile = profiles[site.id];
    return profile && authorizedProfile(site, profile) ? [profile] : [];
  });
  const error = capacityError(filters);
  return (
    <>
      <StationFilters filters={filters} stations={stations} profiles={available} change={setFilters} error={error} />
      {!error && (
        <div className={stations.length > 1 ? "grid gap-4 @4xl:grid-cols-2" : "grid gap-4"}>
          {stations.map((site) => (
            <StationCard key={site.id} site={site} filters={filters} onProfile={onProfile} />
          ))}
          <div className="panel col-span-full hidden only:block">
            <Empty>
              没有符合条件的授权站点
              <Button variant="outline" size="sm" onClick={() => setFilters(defaultFilters)}>
                清空筛选
              </Button>
            </Empty>
          </div>
        </div>
      )}
    </>
  );
}
