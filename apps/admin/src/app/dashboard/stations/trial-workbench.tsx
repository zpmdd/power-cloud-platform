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

export function TrialWorkbench({ editable, closeCreate }: { editable: boolean; closeCreate?: () => void }) {
  const { role, stations, reload } = useStation();
  const list = useResource<unknown>(role, stationPath("S1", "sites/trials"));
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState("");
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
  if (editable && closeCreate) return <CreateTrial catalog={trials} close={closeCreate} />;
  const current = trials.find((site) => site.stationId === selected);
  return (
    <section className="panel min-w-0 p-4" aria-label="一站试验台">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="panel-title">一站试验台 · 虚构测试站（{trials.length}）</h2>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {editable ? "仅用于演示。站名、容量和项目部建站后固定。" : "只读演示，仅运行员可维护。"}
            此处含停用站，不受下方筛选影响。
          </p>
        </div>
        {editable && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus /> 新建虚构测试站
          </Button>
        )}
      </div>
      {!trials.length && <Empty>暂无虚构测试站</Empty>}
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
                {site.stationId} · {capacity(site.capacityMW)} MW · V{site.version} · {site.ownerAlias}
              </p>
              <p className="text-muted-foreground text-xs">
                {site.projectId === "PROJECT-S1" ? "与一站共用" : "独立项目部"} · {site.project} · {site.projectId}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSelected(site.stationId)}
              aria-label={`${editable ? "修改与启停" : "查看档案"} · ${site.name}`}
            >
              {editable ? "修改与启停" : "查看档案"}
            </Button>
          </li>
        ))}
      </ul>
      {editable && creating && <CreateTrial catalog={trials} close={() => setCreating(false)} />}
      {current && (
        <ProfileDialog
          key={`${current.stationId}:${current.version}`}
          profile={current}
          manageTrial
          close={() => setSelected("")}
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
