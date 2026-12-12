import { useId, useState } from "react";

import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { SearchBox } from "./filters";
import { ancestry, type Department, type Directory, toggle } from "./organization";

export function StationTrial({ data }: { data: Directory }) {
  const { station } = useStation();
  const group = useId();
  const [id, select] = useState("");
  const department = data.departments.find((item) => item.id === id && item.enabled);
  if (data.stationId !== station.id) {
    return <p role="alert">组织档案与当前电站不一致，请刷新后重试。</p>;
  }
  if (!data.departments.some((item) => item.enabled)) return <Empty>本站暂无启用的部门，无法试选电站</Empty>;

  return (
    <div className="grid items-start gap-4 @4xl:grid-cols-[17rem_minmax(0,1fr)]">
      <section className="panel">
        <div className="space-y-1 border-b p-4">
          <h2 className="panel-title">{station.name} · 本站部门</h2>
          <p className="text-muted-foreground text-xs leading-5">选择一个启用的部门。切换部门会清空试选。</p>
        </div>
        <fieldset className="min-w-0 space-y-1 p-2">
          <legend className="sr-only">选择本站部门</legend>
          {data.departments.map((item) => (
            <label
              key={item.id}
              style={{ paddingLeft: 10 + ancestry(data.departments, item).length * 16 }}
              className="has-checked:bg-muted/70 hover:has-enabled:bg-accent flex items-center gap-2.5 rounded-lg py-2 pr-2 has-enabled:cursor-pointer"
            >
              <input
                type="radio"
                name={group}
                className="accent-primary size-4 shrink-0"
                disabled={!item.enabled}
                checked={department?.id === item.id}
                onChange={() => select(item.id)}
              />
              <span>
                {item.name}
                <span className="text-muted-foreground block text-xs">
                  {item.code} · {item.enabled ? item.kind : "已停用"}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      </section>
      <StationChoices key={department?.id} department={department} />
    </div>
  );
}

function StationChoices({ department }: { department?: Department }) {
  const { station, stations } = useStation();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const term = query.trim().toLowerCase();
  const matches = stations.filter(
    (site) => site.name.toLowerCase().includes(term) || site.id.toLowerCase().includes(term),
  );
  const chosen = stations.filter((site) => selected.includes(site.id));
  if (!stations.length) return <Empty>当前登录暂无可见电站</Empty>;

  return (
    <section className="panel min-w-0">
      <div className="space-y-2 border-b p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="panel-title">当前登录可见电站 · {stations.length} 站</h2>
          <SearchBox label="搜索电站名称或编号" value={query} change={setQuery} />
        </div>
        <p className="text-muted-foreground text-xs leading-5">
          {department ? `正在为本站的${department.name}试选电站。` : "请先选择本站部门，再勾选电站。"}
          试选仅供核对，不写入草案，不关联其他站的同名部门。离开试选页后清空。
        </p>
      </div>
      {matches.length ? (
        <fieldset disabled={!department} className="max-h-64 min-w-0 space-y-1 overflow-y-auto p-2">
          <legend className="sr-only">试选当前登录可见的电站</legend>
          {matches.map((site) => (
            <label
              key={site.id}
              className="has-checked:bg-muted/70 hover:has-enabled:bg-accent flex items-center gap-2.5 rounded-lg p-2 has-enabled:cursor-pointer"
            >
              <input
                type="checkbox"
                className="accent-primary size-4 shrink-0"
                checked={selected.includes(site.id)}
                onChange={() => setSelected((ids) => toggle(ids, site.id))}
              />
              <span className="min-w-0 wrap-anywhere">{site.name}</span>
              <span className="text-muted-foreground ml-auto shrink-0 text-xs">
                {site.id}
                {site.id === station.id && " · 本站"}
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <Empty>
          未找到匹配的电站
          <Button variant="outline" size="sm" onClick={() => setQuery("")}>
            清除搜索
          </Button>
        </Empty>
      )}
      <div className="space-y-2 border-t p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium" aria-live="polite">
            拟定范围 · 只读核对{department && ` · ${department.name}（${chosen.length} 站）`}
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
