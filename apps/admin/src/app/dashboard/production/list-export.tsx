import { Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { Station } from "@/lib/power";

import { useStation } from "../_components/scope";
import { type ApprovalRequest, requestStates } from "./preapproval";
import { type ProductionTask, productionStatus, productionStatusNames, projectName } from "./production";

type Row = ApprovalRequest | ProductionTask;

function cell(value: string | number | null | undefined) {
  const text = String(value ?? "").replaceAll("\0", "");
  const prefix = /^[=+@-]/.test(text.normalize("NFKC").trimStart()) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

export function listCsv(station: Station, rows: Row[]) {
  const individual = rows.some((row) => "workYear" in row);
  const header = [
    "电站编号",
    "电站",
    "项目部",
    "工单编号",
    "申请编号",
    "工作计划",
    "方案版本",
    "工作任务",
    "类别",
    "周期",
    "计划开始日期",
    "计划结束日期",
    "状态",
    ...(individual ? ["下达年度", "下达备注"] : []),
  ];
  const lines = rows.map((row) => {
    if (row.stationId !== station.id) throw new Error("电站不一致");
    const request = "taskId" in row;
    return [
      station.id,
      station.name,
      projectName(row),
      request ? row.taskId : row.id,
      request ? row.id : row.approvalRequestId,
      row.planName,
      row.planVersion,
      row.title,
      row.category,
      row.cycle,
      row.startDate,
      row.endDate,
      request ? requestStates[row.status] : productionStatusNames[productionStatus(row)],
      ...(individual ? [request ? "" : row.workYear, request ? "" : row.dispatchRemark] : []),
    ];
  });
  return `\uFEFF${[header, ...lines].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}

export function ListExport({ title, rows }: { title: string; rows: Row[] }) {
  const { station } = useStation();
  const filename = `电力云平台-生产任务-${title}-${station.id}（虚构）.csv`;

  function save() {
    if (!rows.length) return;
    try {
      const link = document.createElement("a");
      const csv = listCsv(station, rows);
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      link.href = url;
      link.download = filename;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.click();
      toast.success(`已请求下载 ${filename}`, { description: `当前列表共 ${rows.length} 条` });
    } catch {
      toast.error("导出失败，请刷新本站列表后重试。");
    }
  }

  return (
    <Button className="ml-auto" size="sm" variant="outline" title={filename} disabled={!rows.length} onClick={save}>
      <Download />
      导出当前列表 CSV
    </Button>
  );
}
