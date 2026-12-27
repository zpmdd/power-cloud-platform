import { useState } from "react";

import { Switch } from "radix-ui";

import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { Issued, PlanDiff } from "../standards/changes";
import { type Configuration, type EditorActions, type PlanImpact, SaveDialog } from "../standards/shared";
import { configurationProblem, detailPath, statusRevision } from "./plan-data";

type Props = { plan: Configuration } & Omit<EditorActions, "close">;

export function PlanSwitch({ plan, saved, reload }: Props) {
  const { role, station } = useStation();
  const [open, setOpen] = useState(false);
  const allowed =
    role === "operator" &&
    plan.stationId === station.id &&
    plan.version > 0 &&
    !!plan.workPlan.trim() &&
    plan.bindings.length > 0;
  const impact = useResource<PlanImpact>(role, open && allowed ? `${detailPath(station.id, plan.id)}/impact` : null);
  const action = plan.enabled ? "停用" : "启用";
  const live = impact.data?.plan;
  const problem =
    live &&
    (configurationProblem(plan, live) ??
      (plan.workPlan !== live.workPlan || plan.name !== live.name
        ? "方案名称或工作计划已变化，请刷新后核对。"
        : undefined));
  const revision = statusRevision(plan);

  return (
    <div className="flex items-center gap-2">
      <Switch.Root
        checked={plan.enabled}
        disabled={!allowed}
        aria-label={`方案派单状态 ${plan.name} · ${plan.id}`}
        title={allowed ? `核对并${action}方案` : "请先配置工作计划及引用标准"}
        onCheckedChange={() => setOpen(true)}
        className="bg-muted-foreground/50 focus-visible:ring-ring h-5 w-9 shrink-0 rounded-full p-0.5 focus-visible:ring-2 disabled:opacity-50 data-[state=checked]:bg-(--series-primary)"
      >
        <Switch.Thumb className="block size-4 rounded-full bg-white transition-transform data-[state=checked]:translate-x-4" />
      </Switch.Root>
      {plan.enabled ? "启用" : "停用"}
      {open && allowed && (
        <SaveDialog
          title={`${action}巡检方案`}
          detail={`${plan.name} · #${plan.id} · V${plan.version} · ${plan.enabled ? "停用后不能新派单" : "启用后可手动派单，不会自动派单"}`}
          path={`standards/plans/${encodeURIComponent(plan.id)}`}
          {...revision}
          submitLabel={`确认${action}`}
          canSave={!!live && !problem}
          close={() => setOpen(false)}
          reload={reload}
          saved={saved}
        >
          {impact.data && live && !problem ? (
            <>
              <Issued impact={impact.data} />
              <PlanDiff before={plan} after={{ ...plan, ...revision.expectedPlan }} names={new Map()} />
            </>
          ) : (
            <Pending error={problem ?? impact.error} reload={problem ? reload : impact.reload} />
          )}
        </SaveDialog>
      )}
    </div>
  );
}
