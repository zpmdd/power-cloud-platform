import { Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { Station } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { closedTime, completionTime, lastSubmission, validDay } from "./hazard-ledger";
import { type Hazard, hazardLabels } from "./safety";

function cell(value: string | number | null | undefined) {
  const text = String(value ?? "").replaceAll("\0", "");
  // 只用规范化后的副本识别表格公式和易丢失精度的编号，保留字段原文。
  const probe = text
    .normalize("NFKC")
    .replace(/^[\s\p{Cc}\p{Cf}]+/u, "")
    .trimEnd();
  const prefix = /^(?:[=+@-]|0\d+$|\d{15,}$)/.test(probe) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

export function hazardCsv(station: Station, rows: Hazard[]) {
  const headers = [
    "电站编号",
    "电站（虚构）",
    "隐患编号",
    "关联检查编号",
    "项目部",
    "隐患位置",
    "隐患内容",
    "当前责任人",
    "发现日",
    "整改期限",
    "最近提交时间（东八区）",
    "最近整改说明",
    "复查销号时间（东八区）",
    "当前状态",
    "版本",
    "实际完成时间（最近一次提交自述，东八区）",
  ];
  const lines = rows.map((row) => {
    if (row.stationId !== station.id) throw new Error("隐患所属电站不一致");
    return [
      station.id,
      station.name,
      row.id,
      row.inspectionId,
      row.project,
      row.location,
      row.description,
      row.owner,
      validDay(row.foundDate) ? row.foundDate : "",
      row.dueDate,
      lastSubmission(row),
      row.rectification,
      closedTime(row),
      hazardLabels[row.status],
      row.version,
      completionTime(row),
    ];
  });
  return `\uFEFF${[headers, ...lines].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}

export function HazardExport({ rows }: { rows: Hazard[] }) {
  const { station } = useStation();
  const filename = `电力云平台-${station.id}-隐患台账当前清单（虚构）.csv`;

  function save() {
    if (!rows.length) return;
    try {
      const file = new Blob([hazardCsv(station, rows)], { type: "text/csv;charset=utf-8" });
      const link = document.createElement("a");
      const url = URL.createObjectURL(file);
      link.href = url;
      link.download = filename;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.click();
      toast.success(`已请求下载 ${filename}`, { description: `当前清单共 ${rows.length} 条隐患` });
    } catch {
      toast.error("导出失败，请刷新本站隐患台账后重试。");
    }
  }

  return (
    <Button size="sm" variant="outline" disabled={!rows.length} title={filename} onClick={save}>
      <Download />
      导出当前隐患清单 CSV
    </Button>
  );
}
