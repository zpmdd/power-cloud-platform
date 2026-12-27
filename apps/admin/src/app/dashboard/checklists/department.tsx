import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import type { Report } from "./report";

type Department = { stationId: string; month: string; projectId: string; project: string; occupied: boolean };
type Check =
  | { state: "loading" }
  | { state: "legacy" }
  | { state: "error"; message: string }
  | { state: "ready"; projectId: string; blocked: boolean };

// 项目部编号和占用状态独立于已签名的月检原件。旧报告仍展示当时的项目部名称。
export function checkDepartment(data: Department | null, report: Report): Check {
  if (
    !data ||
    data.stationId !== report.stationId ||
    data.month !== report.month ||
    typeof data.projectId !== "string" ||
    !/^PROJECT-[A-Za-z0-9_-]{1,64}$/.test(data.projectId) ||
    typeof data.project !== "string" ||
    !data.project.trim() ||
    typeof data.occupied !== "boolean" ||
    (report.status === "pending" ? data.project !== report.project : !data.occupied)
  ) {
    return { state: "error", message: "项目部信息与本站月检不符，请刷新核对。" };
  }
  return { state: "ready", projectId: data.projectId, blocked: report.status === "pending" && data.occupied };
}

export async function readDepartment(report: Report, role: Role, signal: AbortSignal): Promise<Check> {
  const path = stationPath(report.stationId, `checklists/department?month=${report.month}`);
  try {
    return checkDepartment(await jsonRequest<Department>(role, path, signal), report);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { state: "legacy" };
    return { state: "error", message: errorMessage(error) };
  }
}

export function useDepartment(report: Report | undefined, role: Role): Check {
  const [loaded, setLoaded] = useState<{ report: Report; role: Role; check: Check }>();
  useEffect(() => {
    if (!report) return;
    const controller = new AbortController();
    void readDepartment(report, role, controller.signal).then((check) => {
      if (!controller.signal.aborted) setLoaded({ report, role, check });
    });
    return () => controller.abort();
  }, [report, role]);
  if (loaded && loaded.report === report && loaded.role === role) return loaded.check;
  return { state: "loading" };
}

export function isReportAvailable(status: Report["status"], check: Check) {
  return status !== "pending" || check.state === "legacy" || (check.state === "ready" && !check.blocked);
}

export function mayFill(report: Report, role: Role, check: Check) {
  if (role !== "operator" || !report.total || (report.status !== "pending" && report.status !== "draft")) return false;
  return isReportAvailable(report.status, check);
}

export function newReportReason(report: Report, check: Check, project?: string) {
  if (project && project !== report.project) return "所选项目部与本站当月检查表不符";
  if (report.status === "draft") return "已有草稿";
  if (report.status === "withdrawn") return "草稿已撤回，原月仍占用，请查看原号详情";
  if (report.status === "submitted") return "已提交";
  if (check.state === "loading") return "正在核对项目部…";
  if (check.state === "error") return check.message;
  if (check.state === "ready" && check.blocked) return "本项目部该月已有月检";
  if (!report.total) return "暂无可填报的检查项";
}

export function DepartmentNotice({ check, refresh }: { check: Check; refresh: () => void }) {
  if (check.state === "loading")
    return (
      <p role="status" className="text-muted-foreground text-xs">
        正在核对项目部…
      </p>
    );
  if (check.state === "legacy") {
    return <p className="text-muted-foreground text-xs">当前服务未提供项目部编号，填报前请核对本月记录。</p>;
  }
  if (check.state === "error") {
    return (
      <div role="alert" className="text-destructive flex flex-wrap items-center gap-2 text-xs">
        <span className="[overflow-wrap:anywhere]">{check.message}</span>
        <Button variant="outline" size="sm" onClick={refresh}>
          重新核对
        </Button>
      </div>
    );
  }
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="[overflow-wrap:anywhere]">项目部编号 {check.projectId}</span>
      {check.blocked ? (
        <span role="status" className="text-destructive">
          本项目部该月已有月检，不能重复填报。本站本月仅显示空模板，填报记录与汇总仅含本站数据。
        </span>
      ) : (
        <span>每个项目部每月限一份月检，含草稿。</span>
      )}
    </div>
  );
}
