import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Issued, PlanDiff, StandardDiff } from "./changes";
import { type EditorActions, Items, Picker, type PlanImpact, type Revision, SaveDialog, type Standard } from "./shared";

export type PreviewTarget = { id: string; name: string; kind: "standard" | "plan"; history: boolean };
type PlanRevision = Revision & { bindings: PlanImpact["plan"]["bindings"] };

function StandardSection({ standard, index }: { standard: Standard; index?: number }) {
  return (
    <section className="overflow-hidden rounded-lg border">
      <div className="space-y-1 p-3 [overflow-wrap:anywhere]">
        <h3 className="font-medium">
          {index !== undefined && `${index + 1}. `}
          {standard.name} · V{standard.version}
        </h3>
        <p className="text-muted-foreground text-xs">
          {standard.groupName && `${standard.groupName} · `}
          {standard.deviceType} · {standard.inspectionType} · 排序 {standard.sortOrder} · {standard.items.length} 项
        </p>
      </div>
      <Items standard={standard} />
    </section>
  );
}

function UpdateDialog({ impact, ...actions }: EditorActions & { impact: PlanImpact }) {
  const { plan, updates } = impact;
  const [chosen, setChosen] = useState<string[]>([]);
  const bindings = updates
    .filter((row) => chosen.includes(row.id) && row.items.length)
    .map(({ id, version }) => ({ id, version }));
  return (
    <SaveDialog
      {...actions}
      title="确认更新标准引用"
      detail={`${plan.name} · 方案 V${plan.version} → V${plan.version + 1}。仅替换勾选的版本，保留顺序、启停、周期和其他配置。`}
      path={`standards/plans/${plan.id}/references`}
      body={{ version: plan.version, bindings }}
      expectedPlan={{
        ...plan,
        version: plan.version + 1,
        bindings: plan.bindings.map((ref) => bindings.find((update) => update.id === ref.id) ?? ref),
      }}
      canSave={bindings.length > 0}
      submitLabel={`确认更新 ${bindings.length} 项引用`}
    >
      <Issued impact={impact} />
      {updates.map((latest) => {
        const current = plan.standards.find((row) => row.id === latest.id);
        if (!current) return null;
        const count = impact.referenceCounts.find((ref) => ref.id === current.id)?.taskCount;
        return (
          <section key={latest.id} className="space-y-2">
            <label className="flex items-start gap-2 font-medium [overflow-wrap:anywhere]">
              <input
                type="checkbox"
                className="accent-primary mt-0.5 size-4 shrink-0"
                disabled={!latest.items.length}
                checked={chosen.includes(latest.id)}
                onChange={(event) =>
                  setChosen(event.target.checked ? [...chosen, latest.id] : chosen.filter((id) => id !== latest.id))
                }
              />
              {current.name} · V{current.version} → V{latest.version}
            </label>
            <p className="text-muted-foreground text-xs">
              本方案已派任务中，{count} 单留有该标准 V{current.version} 的项目快照。
              {!latest.items.length && "最新版没有项目，暂不可更新。"}
            </p>
            <StandardDiff before={current} after={latest} />
          </section>
        );
      })}
    </SaveDialog>
  );
}

function PlanContents({ impact, historical, update }: { impact: PlanImpact; historical: boolean; update: () => void }) {
  const { role } = useStation();
  const { plan, previous, updates } = impact;
  const names = new Map([...(previous?.standards ?? []), ...plan.standards].map((row) => [row.id, row.name]));
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 [overflow-wrap:anywhere]">
        <strong>方案 V{plan.version}</strong>
        <span>{plan.workPlan || "尚未配置"}</span>
        <span>{plan.cycle}</span>
        <span>计划执行数 {plan.plannedExecutionCount ?? "—"}</span>
        <span className={plan.enabled ? "text-(--series-secondary)" : "text-muted-foreground"}>
          {plan.enabled ? "启用" : "停用"}
        </span>
      </div>
      <Issued impact={impact} />
      {!historical && plan.standards.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground text-sm">
            {updates.length ? `${updates.length} 项标准有新版，尚未更新引用。` : "全部引用均为最新版。"}
            {!plan.enabled && "方案已停用，更新引用不会重新启用。"}
          </span>
          {role === "operator" && updates.some((row) => row.items.length > 0) && (
            <Button type="button" size="sm" onClick={update}>
              更新至最新版
            </Button>
          )}
        </div>
      )}
      {previous && (
        <section className="space-y-2">
          <h3 className="font-medium">方案改版对比</h3>
          <PlanDiff before={previous} after={plan} names={names} />
        </section>
      )}
      {!plan.standards.length && <Empty>方案尚未引用标准，暂不能派单。</Empty>}
      {plan.standards.map((standard, index) => {
        const prior = previous?.standards.find((row) => row.id === standard.id);
        const latest = updates.find((row) => row.id === standard.id);
        const count = impact.referenceCounts.find((ref) => ref.id === standard.id)?.taskCount;
        return (
          <div key={standard.id} className="space-y-2">
            <StandardSection standard={standard} index={index} />
            <p className="text-muted-foreground text-xs">
              本方案中有 {count} 个已派任务保留该标准 V{standard.version} 的项目快照。
            </p>
            {prior && prior.version !== standard.version && (
              <details className="space-y-2">
                <summary className="cursor-pointer text-(--series-primary)">
                  本次引用变化 · V{prior.version} → V{standard.version}
                </summary>
                <StandardDiff before={prior} after={standard} />
              </details>
            )}
            {latest && !historical && (
              <details className="space-y-2" open>
                <summary className="cursor-pointer text-(--series-primary)">
                  对比最新版 · V{standard.version} → V{latest.version}
                  {!latest.items.length && "（无巡视项目，暂不可更新）"}
                </summary>
                <StandardDiff before={standard} after={latest} />
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Preview({
  target,
  close,
  onChanged,
}: {
  target: PreviewTarget;
  close: () => void;
  onChanged: () => void;
}) {
  const { station, role } = useStation();
  const [version, setVersion] = useState("");
  const [confirm, setConfirm] = useState(false);
  const isPlan = target.kind === "plan";
  const path = stationPath(station.id, `standards/${isPlan ? "plans/" : ""}${target.id}`);
  const history = useResource<(PlanRevision | Standard)[]>(role, target.history ? `${path}/history` : null);
  const selected = history.data?.find((row) => String(row.version) === version) ?? history.data?.[0];
  const previous = history.data?.find((row) => row.version === (selected?.version ?? 0) - 1);
  const query = selected ? `?version=${selected.version}` : "";
  const record = useResource<PlanImpact>(
    role,
    isPlan && (!target.history || selected) ? `${path}/impact${query}` : null,
  );
  function refresh() {
    close();
    onChanged();
  }
  if (confirm && role === "operator" && !target.history && record.data) {
    return <UpdateDialog impact={record.data} close={() => setConfirm(false)} saved={refresh} reload={refresh} />;
  }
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
          <DialogDescription>
            {station.name} ·{" "}
            {target.history
              ? "按保存时的内容与顺序回看，不改变现行版本。"
              : "派单采用当前启用的方案及其引用版本。周期不会自动触发派单。"}
          </DialogDescription>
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
                history.data.map((row) => [
                  String(row.version),
                  `V${row.version} · ${timestamp(row.at)} · ${row.role === "seed" ? "虚构样例" : "运行员"}`,
                ]),
              )}
            />
            <p className="text-muted-foreground [overflow-wrap:anywhere]">{selected.reason}</p>
          </div>
        )}
        {!isPlan && selected && "items" in selected && (
          <>
            {previous && "items" in previous && <StandardDiff before={previous} after={selected} />}
            <StandardSection standard={selected} />
          </>
        )}
        {isPlan &&
          (!target.history || selected) &&
          (record.data ? (
            <PlanContents impact={record.data} historical={target.history} update={() => setConfirm(true)} />
          ) : (
            <Pending {...record} />
          ))}
      </DialogContent>
    </Dialog>
  );
}
