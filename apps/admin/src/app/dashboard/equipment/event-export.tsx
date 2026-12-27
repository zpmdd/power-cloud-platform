import { Download } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { downloadName } from "@/lib/download-name";
import { type Station, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { accidentTypes, eventStatuses, eventTypes, type Results } from "./records";

function cell(value: string | number) {
  const text = String(value).replaceAll("\0", "");
  // 只对检测用的副本做规范化，保留原名、标点和换行。
  const probe = text
    .normalize("NFKC")
    .replace(/^[\s\p{Cc}\p{Cf}]+/u, "")
    .trimEnd();
  const prefix = /^(?:[=+@-]|0\d+$|\d{15,}$)/.test(probe) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

export function eventCsv(station: Station, rows: Results["items"]) {
  const header = [
    "电站编号",
    "电站（虚构）",
    "事件编号",
    "项目部",
    "事件类型",
    "事件描述",
    "发生时间（东八区）",
    "发现时间（东八区）",
    "完成时间（东八区）",
    "处理状态",
    "版本",
    "事故类别（虚构自述）",
  ];
  const lines = rows.map((item) => {
    if (item.stationId !== station.id || !("description" in item)) throw new Error("本站事件记录不符");
    return [
      station.id,
      station.name,
      item.id,
      item.project,
      eventTypes[item.type],
      item.description,
      timestamp(item.occurredAt),
      item.foundAt ? timestamp(item.foundAt) : "未知",
      item.completedAt ? timestamp(item.completedAt) : "",
      eventStatuses[item.status],
      item.version,
      item.accidentType ? accidentTypes[item.accidentType] : "",
    ];
  });
  return `\uFEFF${[header, ...lines].map((line) => line.map(cell).join(",")).join("\r\n")}\r\n`;
}

export function EventExport({ rows }: { rows: Results["items"] }) {
  const { station } = useStation();
  const filename = downloadName(`${station.id}-不安全事件当前清单（虚构）.csv`);

  function save() {
    if (!rows.length) return;
    try {
      const file = new Blob([eventCsv(station, rows)], { type: "text/csv;charset=utf-8" });
      const link = document.createElement("a");
      const url = URL.createObjectURL(file);
      link.href = url;
      link.download = filename;
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.click();
      toast.success(`已请求下载 ${filename}`, { description: `当前清单共 ${rows.length} 条事件` });
    } catch {
      toast.error("导出失败，请刷新本站事件清单后重试。");
    }
  }

  return (
    <Button size="sm" variant="outline" disabled={!rows.length} title={filename} onClick={save}>
      <Download />
      导出当前事件清单 CSV
    </Button>
  );
}
