import { useState } from "react";

import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { capacity, statusNames } from "./profile";
import { ProfileDialog } from "./profile-dialog";
import { CreateTrial } from "./trial-create";
import { trialCatalog } from "./trial-station";

export function TrialWorkbench({
  editable,
  create,
}: {
  editable: boolean;
  create?: { trigger: HTMLButtonElement; close: () => void };
}) {
  const { role, stations, reload } = useStation();
  const list = useResource<unknown>(role, stationPath("S1", "sites/trials"));
  const [creating, setCreating] = useState<HTMLButtonElement>();
  const [selected, setSelected] = useState<{ id: string; trigger: HTMLButtonElement }>();
  if (list.error)
    return (
      <Pending
        error={`无法读取虚构测试站，旧版服务可能不支持此功能。原站档案仍可使用。${list.error}`}
        reload={list.reload}
      />
    );
  if (list.data === undefined) return <Pending reload={list.reload} />;
  const trials = trialCatalog(list.data, stations);
  if (!trials) return <Pending error="测试站资料不完整或与可选站点不一致，请重新加载站点清单。" reload={reload} />;
  if (editable && create) return <CreateTrial catalog={trials} {...create} />;
  const current = selected && trials.find((site) => site.stationId === selected.id);
  return (
    <section className="panel min-w-0 p-4" aria-label="一站试验台">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="panel-title">一站试验台 · 全部测试站（{trials.length}，含停用）</h2>
        {editable && (
          <Button size="sm" onClick={(event) => setCreating(event.currentTarget)}>
            <Plus /> 新建测试站
          </Button>
        )}
      </div>
      {!trials.length && <Empty>暂无测试站</Empty>}
      <ul className="mt-3 divide-y">
        {trials.map((site) => (
          <li key={site.stationId} className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
            <div className="min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{site.name}</h3>
                <span className={site.status === "active" ? "text-(--series-secondary)" : "text-muted-foreground"}>
                  已{statusNames[site.status]}
                </span>
              </div>
              <p className="text-muted-foreground text-xs tabular-nums">
                {site.stationId} · {capacity(site.capacityMW)} MW · {site.ownerAlias}
              </p>
              <p className="text-muted-foreground text-xs">
                {site.projectId === "PROJECT-S1" ? "与一站共用" : "独立项目部"} · {site.project} · {site.projectId}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={(event) => setSelected({ id: site.stationId, trigger: event.currentTarget })}
              aria-label={`${editable ? "修改与启停" : "查看档案"} · ${site.name}`}
            >
              {editable ? "修改与启停" : "查看档案"}
            </Button>
          </li>
        ))}
      </ul>
      {editable && creating && <CreateTrial catalog={trials} trigger={creating} close={() => setCreating(undefined)} />}
      {selected && current && (
        <ProfileDialog
          key={`${current.stationId}:${current.version}`}
          profile={current}
          manageTrial
          returnFocus={selected.trigger}
          close={() => setSelected(undefined)}
          refresh={reload}
          saved={(next) => {
            toast.success(`${next.name}档案已保存 · 已${statusNames[next.status]} · V${next.version}`);
            reload();
          }}
        />
      )}
    </section>
  );
}
