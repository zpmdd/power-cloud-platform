import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Items, Picker, type PlanDetail, type Revision, type Standard } from "./shared";

export type PreviewTarget = { id: string; name: string; kind: "standard" | "plan"; history: boolean };

function Contents({ record }: { record: Standard | PlanDetail }) {
  const plan = "standards" in record;
  const standards = plan ? record.standards : [record];
  return (
    <div className="min-w-0 space-y-3">
      {plan && (
        <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1">
          <span>{record.workPlan || "尚未配置"}</span>
          <span>{record.cycle}</span>
          <span>{record.enabled ? "演示启用" : "演示停用"}</span>
        </div>
      )}
      {!standards.length && <Empty>方案尚未引用标准</Empty>}
      {standards.map((standard, index) => (
        <section key={standard.id} className="overflow-hidden rounded-lg border">
          <div className="space-y-1 p-3 [overflow-wrap:anywhere]">
            <h3 className="font-medium">
              {plan && `${index + 1}. `}
              {standard.name} · V{standard.version}
            </h3>
            <p className="text-muted-foreground text-xs">
              {standard.deviceType} · {standard.inspectionType} · 排序 {standard.sortOrder} · {standard.items.length} 项
            </p>
          </div>
          <Items standard={standard} />
        </section>
      ))}
    </div>
  );
}

export function Preview({ target, close }: { target: PreviewTarget; close: () => void }) {
  const { station, role } = useStation();
  const [version, setVersion] = useState("");
  const path = stationPath(station.id, `standards/${target.kind === "plan" ? "plans/" : ""}${target.id}`);
  const history = useResource<Revision[]>(role, target.history ? `${path}/history` : null);
  const selected = history.data?.find((row) => String(row.version) === version) ?? history.data?.[0];
  const versionPath = selected ? `${path}?version=${selected.version}` : null;
  const record = useResource<PlanDetail | Standard>(role, target.history ? versionPath : path);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="leading-normal [overflow-wrap:anywhere]">
            {target.name} · {target.history ? "版本历史" : "方案详情"}
          </DialogTitle>
          <DialogDescription>{station.name} · 演示配置，仅展示该版本的项目和顺序。</DialogDescription>
        </DialogHeader>
        {target.history && !history.data && <Pending {...history} />}
        {target.history && history.data?.length === 0 && <Empty>暂无配置历史</Empty>}
        {selected && history.data && (
          <div className="min-w-0 space-y-2">
            <Picker
              label="选择历史版本"
              value={String(selected.version)}
              change={setVersion}
              options={Object.fromEntries(
                history.data.map((revision) => [
                  String(revision.version),
                  `V${revision.version} · ${timestamp(revision.at)} · ${revision.role === "seed" ? "虚构样例" : "运行员"}`,
                ]),
              )}
            />
            <p className="text-muted-foreground [overflow-wrap:anywhere]">{selected.reason}</p>
          </div>
        )}
        {(!target.history || selected) && (record.data ? <Contents record={record.data} /> : <Pending {...record} />)}
      </DialogContent>
    </Dialog>
  );
}
