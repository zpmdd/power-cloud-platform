import { Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { downloadName } from "@/lib/download-name";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { businessHref } from "../_components/workspace/business";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { type Details, detailPath, detailProblem } from "../plans/plan-data";
import { type Configuration, Items } from "../standards/shared";
import { focusDialogTitle } from "./dialog-focus";
import {
  type DirectoryRow,
  directoryCsv,
  type InspectionListing,
  inspectionPlans,
  inspectionSnapshot,
} from "./plan-directory";
import type { Production } from "./production";

export function useInspectionDirectory(directory: boolean) {
  const { role, station, hiddenPages } = useStation();
  const menu = useMenuApplication();
  const visible =
    directory &&
    !hiddenPages?.includes("plans") &&
    !hiddenPages?.includes("work-inspection-plans") &&
    !!menu?.available.some((page) => page.url === businessHref("inspection-plans"));
  const resource = useResource<InspectionListing>(role, visible ? stationPath(station.id, "standards/plans") : null);
  const plans = inspectionPlans(resource.data, station.id);
  let notice = "";
  if (visible && !plans) {
    if (resource.error) notice = `巡检方案未载入，${resource.error}`;
    else if (resource.data !== undefined) notice = "巡检目录站点或版本不符，请刷新核对。";
    else notice = "正在读取巡检方案…";
  }
  return { visible, plans, notice, pending: visible && resource.data === undefined && !resource.error };
}

export function InspectionDetails({ plan, close }: { plan: Configuration; close: () => void }) {
  const { role, station } = useStation();
  const path = `${detailPath(station.id, plan.id)}?version=${plan.version}`;
  const resource = useResource<Details>(role, path);
  const { data } = resource;
  const issue = data && detailProblem(plan, data);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent onOpenAutoFocus={focusDialogTitle} className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle tabIndex={-1} className="wrap-anywhere whitespace-pre-wrap">
            巡检方案 · {plan.name} · V{plan.version}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {plan.id} · {plan.enabled ? "启用" : "停用"} · {plan.cycle}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid min-w-0 gap-x-4 gap-y-1 wrap-anywhere whitespace-pre-wrap sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="font-medium">计划描述</dt>
          <dd>{plan.description ?? "—"}</dd>
          <dt className="font-medium">关联工作计划</dt>
          <dd>{plan.workPlan || "未填写"}</dd>
        </dl>
        {!data && <Pending {...resource} />}
        {issue && (
          <p role="alert" className="text-destructive text-sm">
            {issue}
          </p>
        )}
        {data &&
          !issue &&
          data.standards.map((standard) => (
            <section className="min-w-0 space-y-2" key={standard.id}>
              <h3 className="text-sm font-medium wrap-anywhere">
                {standard.name} · V{standard.version}
              </h3>
              <Items standard={standard} />
            </section>
          ))}
      </DialogContent>
    </Dialog>
  );
}

type ExportProps = {
  rows: DirectoryRow[];
  production?: string;
  inspection?: string;
  disabled: boolean;
  refresh: () => void;
};

export function DirectoryExport({ rows, production, inspection, disabled, refresh }: ExportProps) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  const sid = station.id;
  async function verify(signal: AbortSignal) {
    const [current, listing] = await Promise.all([
      production ? jsonRequest<Production>(role, stationPath(sid, "production"), signal) : undefined,
      inspection ? jsonRequest<InspectionListing>(role, stationPath(sid, "standards/plans"), signal) : undefined,
    ]);
    if (production && (!current || current.stationId !== sid || current.plansSnapshot !== production))
      throw new ApiError("生产方案目录已变化，请刷新核对后再导出。", 409);
    if (inspection) {
      const plans = inspectionPlans(listing, sid);
      if (!plans || inspectionSnapshot(plans) !== inspection)
        throw new ApiError("巡检方案目录已变化，请刷新核对后再导出。", 409);
    }
    return directoryCsv(rows, current?.availablePlanIds);
  }
  function save(csv: string) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.href = url;
    link.download = downloadName(`生产计划方案-${sid}（虚构）.csv`);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || (!production && !inspection) || busy || !!failure?.conflict}
        onClick={() => void execute(verify, save)}
      >
        <Download />
        {busy ? "核对版本…" : "导出 CSV"}
      </Button>
      <Failure failure={failure} onRefresh={refresh} />
    </>
  );
}
