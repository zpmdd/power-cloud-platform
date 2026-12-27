import { useState } from "react";

import { Switch } from "radix-ui";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { Issued, PlanDiff } from "../standards/changes";
import { type Configuration, type EditorActions, type PlanImpact, SaveDialog } from "../standards/shared";
import { configurationProblem, detailPath, statusRevision } from "./plan-data";

type Props = { plan: Configuration; stopOnly?: boolean } & Omit<EditorActions, "close">;

const stopEffect = "停用后不再派发新任务，已生成任务不受影响";

export function PlanStatusTrigger({
  plan,
  stopOnly,
  disabled,
  onOpen,
}: Pick<Props, "plan" | "stopOnly"> & { disabled: boolean; onOpen: () => void }) {
  if (stopOnly) {
    if (disabled) return null;
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        aria-label={`停止新派 ${plan.name} · ${plan.id}`}
        title={stopEffect}
        onClick={onOpen}
      >
        停止新派
      </Button>
    );
  }
  const title = plan.enabled ? `核对并停用方案。${stopEffect}` : "核对并启用方案";
  return (
    <div className="flex items-center gap-2">
      <Switch.Root
        checked={plan.enabled}
        disabled={disabled}
        aria-label={`方案派单状态 ${plan.name} · ${plan.id}`}
        title={disabled ? "请先配置工作计划及引用标准" : title}
        onCheckedChange={onOpen}
        className="bg-muted-foreground/50 focus-visible:ring-ring h-5 w-9 shrink-0 rounded-full p-0.5 focus-visible:ring-2 disabled:opacity-50 data-[state=checked]:bg-(--series-primary)"
      >
        <Switch.Thumb className="block size-4 rounded-full bg-white transition-transform data-[state=checked]:translate-x-4" />
      </Switch.Root>
      {plan.enabled ? "启用" : "停用"}
    </div>
  );
}

export function PlanSwitch({ plan, stopOnly, saved, reload }: Props) {
  const { role, station } = useStation();
  const [open, setOpen] = useState(false);
  const allowed =
    role === "operator" &&
    plan.stationId === station.id &&
    (!stopOnly || plan.enabled) &&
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
    <>
      <PlanStatusTrigger plan={plan} stopOnly={stopOnly} disabled={!allowed} onOpen={() => setOpen(true)} />
      {open && allowed && (
        <SaveDialog
          title={`${action}巡检方案`}
          detail={`${plan.name} · #${plan.id} · V${plan.version} · ${plan.enabled ? stopEffect : "启用后可手动派单，不会自动派单"}`}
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
    </>
  );
}
