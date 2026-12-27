import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import { Eye, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import type { Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useWorkspace } from "../_components/workspace/workspace";
import { ListTools, useTableRows } from "../organization/list-tools";
import {
  capacityCell,
  defaultFilters,
  type Filters,
  fieldValue,
  matches,
  type SiteProfile,
  selectStations,
} from "./profile";
import { ProfileDialog } from "./profile-dialog";
import { StationFilters } from "./station-filters";
import { finishTableRefresh, initialTableFilters, rememberTableFilters } from "./station-refresh";
import { authorizedProfile, profileAccess, trialStation } from "./trial-station";

function StationRecord({ site, record }: { site: Station; record: (id: string, profile: SiteProfile | null) => void }) {
  const { role, reload } = useStation();
  const resource = useResource<SiteProfile>(role, stationPath(site.id, "sites"));
  const { data, error } = resource;
  const profile = data && authorizedProfile(site, data) ? data : null;
  useEffect(() => {
    if (data !== undefined || error) record(site.id, profile);
  }, [site.id, data, error, profile, record]);
  if (!error && (data === undefined || profile)) return null;
  return (
    <Pending
      error={`${site.name} · ${error ?? "档案与授权站点不一致，请重新读取。"}`}
      reload={trialStation(site) ? reload : resource.reload}
    />
  );
}

export function StationTable({ create, creating }: { create?: () => void; creating: boolean }) {
  const scope = useStation();
  const { station, stations, role, mayLeave, reload } = scope;
  const { recent } = useWorkspace();
  const options = stationOptions(stations);
  const sites = options.sites.filter((site) => options.selectable(site.id));
  const [records, setRecords] = useState(new Map<string, SiteProfile | null>());
  const record = useCallback((id: string, profile: SiteProfile | null) => {
    setRecords((prev) => (prev.get(id) === profile ? prev : new Map(prev).set(id, profile)));
  }, []);
  const [filters, setFilters] = useState(() => initialTableFilters(recent, scope));
  useLayoutEffect(() => finishTableRefresh(recent), [recent]);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<{ profile: SiteProfile; readOnly: boolean }>();
  const loading = sites.some((site) => !records.has(site.id));
  const loaded = sites.flatMap((site) => {
    const profile = records.get(site.id);
    return profile && authorizedProfile(site, profile) ? [{ site, profile }] : [];
  });
  const rows = loaded.filter(({ site, profile }) => matches(site, profile, filters, "table"));
  const { visible, first, pager } = useTableRows(rows, {});
  const chosen = rows.filter(({ site }) => selected.includes(site.id));
  const target = chosen.length === 1 ? chosen[0].profile : undefined;
  const pageIds = visible.map(({ site }) => site.id);
  const checked = pageIds.filter((id) => selected.includes(id)).length;

  function change(next: Filters) {
    setFilters(next);
    setSelected([]);
    first();
  }
  function toggle(ids: string[], add: boolean) {
    setSelected((prior) => selectStations(prior, ids, add));
  }
  function editable(profile: SiteProfile) {
    return !creating && profileAccess(localIdentity, station.id, role, profile, false) !== "read";
  }
  function refresh() {
    if (!mayLeave()) return;
    rememberTableFilters(recent, scope, filters);
    reload();
  }
  return (
    <section className="panel @container min-w-0" aria-label="电站档案列表">
      <ListTools
        label="电站列表"
        summary="电站列表"
        filtering={Object.entries(defaultFilters).some(([key, value]) => filters[key as keyof Filters] !== value)}
        reset={() => change(defaultFilters)}
        refresh={refresh}
        onSearch={first}
        actions={
          <>
            {create && (
              <Button size="sm" onClick={create} title={creating ? "取消新增" : "新增虚构测试站"}>
                {!creating && <Plus />} {creating ? "取消新增" : "新增"}
              </Button>
            )}
            {role === "operator" && (
              <Button
                variant="outline"
                size="sm"
                disabled={!target || !editable(target)}
                title={target ? `修改${target.name}档案` : "请勾选一个电站"}
                onClick={() => target && setDialog({ profile: target, readOnly: false })}
              >
                <Pencil /> 修改
              </Button>
            )}
            {chosen.length > 0 && (
              <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 text-xs">
                <span className="wrap-anywhere">
                  已选 {target ? `${target.name} · ${target.stationId}` : `${chosen.length} 站`}
                </span>
                <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
                  清空选择
                </Button>
              </div>
            )}
          </>
        }
      >
        <StationFilters
          table
          loading={loading}
          filters={filters}
          stations={loaded.map(({ site }) => site)}
          profiles={loaded.map(({ profile }) => profile)}
          change={change}
        />
      </ListTools>
      {sites.length !== options.sites.length && (
        <Pending error="部分电站的编号或名称需核对，请刷新授权清单。" reload={refresh} />
      )}
      {sites.map((site) => (
        <StationRecord key={site.id} site={site} record={record} />
      ))}
      {loading ? (
        <Pending reload={refresh} />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="data-table" aria-label="已授权电站">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      className="accent-primary size-4 align-middle"
                      aria-label="全选本页电站"
                      title="全选本页电站"
                      disabled={!pageIds.length}
                      checked={checked > 0 && checked === pageIds.length}
                      ref={(node) => {
                        if (node) node.indeterminate = checked > 0 && checked < pageIds.length;
                      }}
                      onChange={(event) => toggle(pageIds, event.target.checked)}
                    />
                  </th>
                  <th>电站名称</th>
                  <th>调度名称</th>
                  <th>业主简称</th>
                  <th>电站类型</th>
                  <th>服务方式</th>
                  <th>电站状态</th>
                  <th>电站地址</th>
                  <th className="text-right">核定容量 (MW)</th>
                  <th className="text-right">实际容量 (MW)</th>
                  <th className="bg-muted sticky right-0">操作</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(({ site, profile }) => (
                  <tr key={site.id}>
                    <td>
                      <input
                        type="checkbox"
                        className="accent-primary size-4 align-middle"
                        aria-label={`选择${options.label(site)}`}
                        checked={selected.includes(site.id)}
                        onChange={(event) => toggle([site.id], event.target.checked)}
                      />
                    </td>
                    <td>{options.label(site)}</td>
                    <td>{fieldValue(profile, "dispatchName")}</td>
                    <td>{fieldValue(profile, "ownerShortName")}</td>
                    <td>{fieldValue(profile, "stationType")}</td>
                    <td>{fieldValue(profile, "serviceMode")}</td>
                    <td>{fieldValue(profile, "serviceStatus")}</td>
                    <td className="max-w-64 min-w-32 wrap-anywhere whitespace-normal">
                      {fieldValue(profile, "address")}
                    </td>
                    <td className="text-right">{capacityCell(profile.approvedMW)}</td>
                    <td className="text-right">{capacityCell(profile.actualMW)}</td>
                    <td className="bg-card sticky right-0">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title="查看档案"
                        aria-label={`查看${options.label(site)}档案`}
                        disabled={creating}
                        onClick={() => setDialog({ profile, readOnly: true })}
                      >
                        <Eye />
                      </Button>
                      {editable(profile) && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title="修改档案"
                          aria-label={`修改${options.label(site)}档案`}
                          onClick={() => setDialog({ profile, readOnly: false })}
                        >
                          <Pencil />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && loaded.length > 0 && (
            <Empty>
              没有符合条件的电站
              <Button size="sm" variant="outline" onClick={() => change(defaultFilters)}>
                清空筛选
              </Button>
            </Empty>
          )}
          {pager}
        </>
      )}
      {dialog && (
        <ProfileDialog
          profile={dialog.profile}
          readOnly={dialog.readOnly}
          close={() => setDialog(undefined)}
          refresh={reload}
          saved={(next) => {
            setDialog(undefined);
            setSelected([]);
            if (next.trial) reload();
            else record(next.stationId, next);
            toast.success(`${next.name}档案已保存 · V${next.version}`);
          }}
        />
      )}
    </section>
  );
}
