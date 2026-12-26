import { useCallback, useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Station } from "@/lib/power";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import type { SiteProfile } from "../stations/profile";
import { authorizedProfile } from "../stations/trial-station";
import { Branch, SearchBox } from "./filters";
import { choiceName, type Directory, toggle } from "./organization";
import { departmentTree } from "./organization-view";

export function StationTrial({
  data,
  showDraft,
}: {
  data: Directory;
  showDraft: (kind: "roleIds" | "userIds") => void;
}) {
  const { station, stations } = useStation();
  const group = useId();
  const [id, select] = useState("");
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(() => data.departments.map((item) => item.id));
  const [aliases, setAliases] = useState(new Map<string, string | null>());
  const record = useCallback((id: string, alias: string | null) => {
    setAliases((old) => (old.get(id) === alias ? old : new Map(old).set(id, alias)));
  }, []);
  const { term, visibleTree } = departmentTree(data.departments, query, collapsed);
  const department = data.departments.find((item) => item.id === id && item.enabled);
  const options = stationOptions(stations);
  const sites = department ? options.sites.filter((site) => options.selectable(site.id)) : [];
  if (data.stationId !== station.id) {
    return <p role="alert">组织档案与当前电站不一致，请刷新后重试。</p>;
  }
  if (!data.departments.some((item) => item.enabled)) return <Empty>本站暂无启用的部门，无法试选电站</Empty>;

  return (
    <div className="grid items-start gap-4 @4xl:grid-cols-[17rem_minmax(0,1fr)]">
      <section className="panel">
        <div className="space-y-2 border-b p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="panel-title bg-muted rounded-md px-3 py-1.5">部门</h2>
            <Button variant="ghost" size="sm" title="前往本站授权草案中的角色" onClick={() => showDraft("roleIds")}>
              角色
            </Button>
            <Button variant="ghost" size="sm" title="前往本站授权草案中的用户" onClick={() => showDraft("userIds")}>
              用户
            </Button>
          </div>
          <SearchBox label="搜索部门名称或编号" value={query} change={setQuery} />
          <p className="text-muted-foreground text-xs leading-5">
            切换部门或离开会清空试选。角色和用户在本站授权草案中查看。
          </p>
        </div>
        <fieldset className="min-w-0 space-y-1 p-2">
          <legend className="sr-only">选择本站部门</legend>
          {visibleTree.map(({ item, parents, match }) => (
            <div
              key={item.id}
              style={{ paddingLeft: parents.length * 14 }}
              className="has-checked:bg-muted/70 flex items-center gap-1 rounded-lg"
            >
              {!term && data.departments.some((d) => d.parentId === item.id) ? (
                <Branch
                  name={choiceName(data.departments, item)}
                  open={!collapsed.includes(item.id)}
                  toggle={() => setCollapsed(toggle(collapsed, item.id))}
                />
              ) : (
                <span className="size-6 shrink-0" />
              )}
              <label className="hover:has-enabled:bg-accent flex min-w-0 flex-1 items-center gap-2 rounded-md py-2 pr-2 has-enabled:cursor-pointer">
                <input
                  type="radio"
                  name={group}
                  className="accent-primary size-4 shrink-0"
                  disabled={!item.enabled}
                  checked={department?.id === item.id}
                  onChange={() => select(item.id)}
                />
                <span className={term && !match ? "text-muted-foreground wrap-anywhere" : "wrap-anywhere"}>
                  {choiceName(data.departments, item)}
                  <span className="text-muted-foreground block text-xs">
                    {item.code} · {item.enabled ? item.kind : "已停用"}
                  </span>
                </span>
              </label>
            </div>
          ))}
          {!visibleTree.length && <Empty>没有匹配的部门</Empty>}
        </fieldset>
      </section>
      {sites.map((site) => (
        <StationAlias key={site.id} site={site} record={record} />
      ))}
      <StationChoices
        key={department?.id}
        sites={sites}
        aliases={aliases}
        label={department && choiceName(data.departments, department)}
        owner={department?.id === data.ownerDepartmentId}
      />
    </div>
  );
}

function StationAlias({ site, record }: { site: Station; record: (id: string, alias: string | null) => void }) {
  const { role } = useStation();
  const { data, error } = useResource<SiteProfile>(role, stationPath(site.id, "sites"));
  useEffect(() => {
    if (data !== undefined || error)
      record(
        site.id,
        data && authorizedProfile(site, data) && typeof data.ownerAlias === "string" ? data.ownerAlias : null,
      );
  }, [data, error, site, record]);
  return null;
}

function StationChoices({
  label,
  owner,
  sites,
  aliases,
}: {
  label?: string;
  owner: boolean;
  sites: Station[];
  aliases: ReadonlyMap<string, string | null>;
}) {
  const { station, stations } = useStation();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const term = query.trim().toLowerCase();
  const region = (site: Station) => [site.region?.province?.name, site.region?.city?.name].filter(Boolean).join(" / ");
  const matches = sites.filter((site) =>
    [site.name, site.id, aliases.get(site.id), region(site)].some((text) => text?.toLowerCase().includes(term)),
  );
  const chosen = sites.filter((site) => selected.includes(site.id));
  const all = matches.length > 0 && matches.every((site) => selected.includes(site.id));
  const pending = sites.some((site) => !aliases.has(site.id));
  if (!stations.length) return <Empty>当前登录暂无可见电站</Empty>;

  return (
    <section className="panel min-w-0">
      <div className="space-y-2 border-b p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title wrap-anywhere">部门{label && ` · ${label}`}</h2>
          <SearchBox label="电站名称、编号、业主简称或地区" value={query} change={setQuery} />
        </div>
        <p className="text-muted-foreground text-xs leading-5">
          {label
            ? `当前登录可见电站 · ${sites.length} 站。所属部门仅核对本站管理部门，其他站点未提供。`
            : "请先选择本站部门，再勾选电站。"}
          试选仅供核对，不写入草案，不关联其他站的同名部门。离开试选页后清空。
        </p>
      </div>
      <div className="max-h-80 overflow-auto">
        <table className="data-table" aria-label="试选当前登录可见的电站">
          <thead className="bg-background sticky top-0 z-10">
            <tr>
              <th>电站名称</th>
              <th title="取自电站档案的业主别名">业主简称</th>
              <th>所在地区</th>
              <th>所属部门</th>
              <th>
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    aria-label="试选全部筛选结果"
                    className="accent-primary size-4"
                    disabled={!matches.length || pending}
                    checked={all}
                    onChange={() => {
                      const ids = matches.map((site) => site.id);
                      setSelected(
                        all ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])],
                      );
                    }}
                  />
                  试选
                </label>
              </th>
            </tr>
          </thead>
          <tbody>
            {matches.map((site) => (
              <tr key={site.id}>
                <td>
                  {site.name}
                  <p className="text-muted-foreground text-xs">
                    {site.id}
                    {site.id === station.id && " · 本站"}
                  </p>
                </td>
                <td>{aliases.has(site.id) ? (aliases.get(site.id) ?? "未提供") : "读取中…"}</td>
                <td>{region(site) || "未提供"}</td>
                <td>
                  {site.id === station.id ? (
                    <input
                      className="size-4"
                      type="checkbox"
                      disabled
                      checked={owner}
                      aria-label="所选部门为本站管理部门"
                    />
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`试选${site.name} · ${site.id}`}
                    className="accent-primary size-4"
                    checked={selected.includes(site.id)}
                    onChange={() => setSelected((ids) => toggle(ids, site.id))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!label && <Empty>暂无数据，请先选择部门</Empty>}
      {label &&
        !matches.length &&
        (pending ? (
          <Empty>正在读取业主简称…</Empty>
        ) : (
          <Empty>
            未找到匹配的电站
            <Button variant="outline" size="sm" onClick={() => setQuery("")}>
              清除搜索
            </Button>
          </Empty>
        ))}
      <div className="space-y-2 border-t p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium" aria-live="polite">
            拟定范围 · 只读核对{label && ` · ${label}（${chosen.length} 站）`}
          </h3>
          <Button variant="ghost" size="sm" disabled={!chosen.length} onClick={() => setSelected([])}>
            清空试选
          </Button>
        </div>
        {chosen.length ? (
          <ul className="divide-y">
            {chosen.map((site) => (
              <li key={site.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <span className="wrap-anywhere">
                  {site.name}（{site.id}）
                </span>
                <span className="text-muted-foreground text-xs">界面试选 · 仅本次预览 · 未保存，正式权限不变</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-xs">尚未试选电站</p>
        )}
      </div>
    </section>
  );
}
