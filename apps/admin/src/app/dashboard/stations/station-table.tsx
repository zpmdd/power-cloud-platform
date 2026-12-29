import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Pencil, Plus, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import type { Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import {
  capacity,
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
import { StationNameCell } from "./station-name-cell";
import { type TableQuery, tableSummary } from "./station-refresh";
import styles from "./stations.module.css";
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

function StationStatus({ profile }: { profile: SiteProfile }) {
  const status = fieldValue(profile, "serviceStatus");
  return (
    <span className={styles.status} data-serving={status === "服务中"}>
      {status}
    </span>
  );
}

function StationPreview({
  profile,
  selected,
  creating,
  view,
}: {
  profile?: SiteProfile;
  selected: number;
  creating: boolean;
  view: (profile: SiteProfile, trigger: HTMLButtonElement) => void;
}) {
  return (
    <aside className={`panel ${styles.preview}`} aria-label="电站档案摘要">
      <header>
        <h2>电站档案</h2>
        {profile && <span>{selected ? "已选电站" : "工作台当前站"}</span>}
      </header>
      {profile ? (
        <>
          <div className={styles.identity}>
            <h3>{profile.name}</h3>
            <span>
              {profile.stationId} · V{profile.version}
            </span>
            <StationStatus profile={profile} />
          </div>
          <dl>
            <div>
              <dt>项目部</dt>
              <dd>{profile.project}</dd>
            </div>
            <div>
              <dt>业主</dt>
              <dd>{profile.owner || "未提供"}</dd>
            </div>
            <div>
              <dt>服务方式</dt>
              <dd>{fieldValue(profile, "serviceMode")}</dd>
            </div>
            <div>
              <dt>电压等级</dt>
              <dd>{fieldValue(profile, "voltageLevel")}</dd>
            </div>
          </dl>
          <h3>
            容量核对 <span>MW</span>
          </h3>
          <dl className={styles.figures}>
            <div>
              <dt>装机容量</dt>
              <dd>{capacity(profile.capacityMW)}</dd>
            </div>
            <div>
              <dt>核定容量</dt>
              <dd>{capacityCell(profile.approvedMW)}</dd>
            </div>
            <div>
              <dt>实际容量</dt>
              <dd>{capacityCell(profile.actualMW)}</dd>
            </div>
            <div>
              <dt>并网容量</dt>
              <dd>{capacityCell(profile.connectedMW)}</dd>
            </div>
          </dl>
          <footer>
            <Button variant="outline" disabled={creating} onClick={(event) => view(profile, event.currentTarget)}>
              查看完整档案
            </Button>
          </footer>
        </>
      ) : (
        <p>{selected > 1 ? `已选 ${selected} 站，请仅勾选一个电站核对档案。` : "未选中电站。单选后可在此核对档案。"}</p>
      )}
    </aside>
  );
}

export function StationTable({
  sites,
  label,
  query,
  setQuery,
  refresh,
  create,
  creating,
}: {
  sites: Station[];
  label: (site: Station) => string;
  query: TableQuery;
  setQuery: (next: TableQuery) => void;
  refresh: () => void;
  create?: () => void;
  creating: boolean;
}) {
  const { station, role, reload } = useStation();
  const { filters, open, more } = query;
  const filterId = useId();
  const result = useRef<HTMLHeadingElement>(null);
  const [records, setRecords] = useState(new Map<string, SiteProfile | null>());
  const record = useCallback((id: string, profile: SiteProfile | null) => {
    setRecords((prev) => (prev.get(id) === profile ? prev : new Map(prev).set(id, profile)));
  }, []);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<{ profile: SiteProfile; readOnly: boolean; trigger: HTMLButtonElement }>();
  const loading = sites.some((site) => !records.has(site.id));
  const loaded = sites.flatMap((site) => {
    const profile = records.get(site.id);
    return profile && authorizedProfile(site, profile) ? [{ site, profile }] : [];
  });
  const profiles = loaded.map(({ profile }) => profile);
  const summary = tableSummary(query, profiles, loading);
  const rows = loaded.filter(({ site, profile }) => matches(site, profile, filters, "table"));
  const { visible, first, pager } = useTableRows(rows, {});
  const chosen = rows.filter(({ site }) => selected.includes(site.id));
  const target = chosen.length === 1 ? chosen[0].profile : undefined;
  const preview = chosen.length ? target : visible.find(({ site }) => site.id === station.id)?.profile;
  const pageIds = visible.map(({ site }) => site.id);
  const checked = pageIds.filter((id) => selected.includes(id)).length;

  function view(profile: SiteProfile, trigger: HTMLButtonElement) {
    setDialog({ profile, readOnly: true, trigger });
  }
  function change(next: Filters) {
    setQuery({ ...query, filters: next });
    setSelected([]);
    first();
  }
  function toggle(ids: string[], add: boolean) {
    setSelected((prior) => selectStations(prior, ids, add));
  }
  function editable(profile: SiteProfile) {
    return !creating && profileAccess(localIdentity, station.id, role, profile, false) !== "read";
  }
  const toggleLabel = `${open ? "收起" : "展开"}电站列表筛选`;
  const canEdit = target && editable(target);
  let editLabel = "请勾选一个电站";
  if (target) editLabel = canEdit ? `修改${target.name}档案` : "该电站档案只读";
  if (creating) editLabel = "请先完成或取消新增";
  const unavailable = !loading && loaded.length < sites.length;
  return (
    <div className={styles.layout}>
      <section className={`panel ${styles.panel}`} aria-label="电站档案列表">
        <form
          id={filterId}
          hidden={!open}
          className={styles.filters}
          aria-label="筛选授权电站"
          onSubmit={(event) => {
            event.preventDefault();
            first();
            result.current?.focus();
          }}
        >
          <StationFilters
            table
            more={more}
            toggleMore={() => setQuery({ ...query, more: !more })}
            loading={loading}
            filters={filters}
            stations={loaded.map(({ site }) => site)}
            profiles={profiles}
            change={change}
          />
        </form>
        <div className={styles.bar}>
          <div className={styles.results}>
            <h2 ref={result} tabIndex={-1}>
              电站列表
            </h2>
            <span aria-live="polite">
              {loading && "读取中…"}
              {unavailable && `已读取 ${loaded.length}/${sites.length} 站 · `}
              {!loading && (loaded.length ? `${rows.length} 条` : "暂无可用档案")}
            </span>
            {summary && <span className={styles.summary}>{summary}</span>}
            {chosen.length > 0 && (
              <span className={styles.selection} aria-live="polite">
                <span>
                  已选 <strong>{target ? `${target.name} · ${target.stationId}` : `${chosen.length} 站`}</strong>
                </span>
                <Button
                  variant="outline"
                  onClick={() => {
                    setSelected([]);
                    result.current?.focus();
                  }}
                >
                  清空选择
                </Button>
              </span>
            )}
          </div>
          <div className={styles.actions}>
            {create && (
              <Button variant="outline" onClick={create} title={creating ? "取消新增" : "新增虚构测试站"}>
                {!creating && <Plus />} {creating ? "取消新增" : "新增测试站"}
              </Button>
            )}
            {role === "operator" && (
              <span title={editLabel}>
                <Button
                  variant="outline"
                  disabled={!canEdit}
                  aria-description={editLabel}
                  title={editLabel}
                  onClick={(event) =>
                    canEdit && setDialog({ profile: target, readOnly: false, trigger: event.currentTarget })
                  }
                >
                  <Pencil /> 修改
                </Button>
              </span>
            )}
            <div className={styles.tools}>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-expanded={open}
                aria-controls={filterId}
                title={toggleLabel}
                aria-label={toggleLabel}
                onClick={() => setQuery({ ...query, open: !open })}
              >
                <Search />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                title="按当前条件刷新电站列表"
                aria-label="刷新电站列表"
                onClick={refresh}
              >
                <RefreshCw />
              </Button>
            </div>
          </div>
        </div>
        {sites.map((site) => (
          <StationRecord key={site.id} site={site} record={record} />
        ))}
        {loading ? (
          <Pending reload={refresh} />
        ) : (
          <>
            <section
              className={styles.scroll}
              aria-label="授权电站表格，可横向滚动"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: 让键盘用户能聚焦窄屏表格并横向查看容量及操作。
              tabIndex={0}
            >
              <table className={styles.table} aria-label="已授权电站">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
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
                    <th>
                      核定容量 <span>(MW)</span>
                    </th>
                    <th>
                      实际容量 <span>(MW)</span>
                    </th>
                    <th className={styles.operations}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(({ site, profile }) => (
                    <tr key={site.id} data-selected={selected.includes(site.id)}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`选择${label(site)}`}
                          checked={selected.includes(site.id)}
                          onChange={(event) => toggle([site.id], event.target.checked)}
                        />
                      </td>
                      <StationNameCell value={label(site)} />
                      <StationNameCell value={fieldValue(profile, "dispatchName")} />
                      <StationNameCell value={fieldValue(profile, "ownerShortName")} />
                      <td>{fieldValue(profile, "stationType")}</td>
                      <td>{fieldValue(profile, "serviceMode")}</td>
                      <td>
                        <StationStatus profile={profile} />
                      </td>
                      <td>{fieldValue(profile, "address")}</td>
                      <td>{capacityCell(profile.approvedMW)}</td>
                      <td>{capacityCell(profile.actualMW)}</td>
                      <td className={styles.operations}>
                        <Button
                          variant="link"
                          title="查看档案"
                          aria-label={`查看${label(site)}档案`}
                          disabled={creating}
                          onClick={(event) => view(profile, event.currentTarget)}
                        >
                          查看
                        </Button>
                        {editable(profile) && (
                          <Button
                            variant="link"
                            title="修改档案"
                            aria-label={`修改${label(site)}档案`}
                            onClick={(event) => setDialog({ profile, readOnly: false, trigger: event.currentTarget })}
                          >
                            修改
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            {!rows.length && loaded.length > 0 && (
              <Empty>
                {unavailable ? "已读取的电站档案中没有匹配项" : "当前条件下没有符合的授权电站"}
                <Button size="sm" variant="outline" onClick={() => change(defaultFilters)}>
                  清空筛选
                </Button>
              </Empty>
            )}
            {loaded.length > 0 && <div className={styles.pagination}>{pager}</div>}
          </>
        )}
      </section>
      {!loading && <StationPreview profile={preview} selected={chosen.length} creating={creating} view={view} />}
      {dialog && (
        <ProfileDialog
          profile={dialog.profile}
          returnFocus={dialog.trigger}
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
    </div>
  );
}
