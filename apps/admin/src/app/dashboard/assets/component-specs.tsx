import { useState } from "react";

import { Button } from "@/components/ui/button";

import { PreviewDialog } from "../_components/preview-dialog";
import type { Parameter, Part } from "./assets";

function ParameterSource({ row }: { row: Parameter }) {
  if (!row.version || !row.sourceLine) return null;
  return (
    <span className="text-muted-foreground ml-2 inline-block text-xs">
      登记 v{row.version} · 样表第 {row.sourceLine} 行
    </span>
  );
}

export function ComponentRows({ parts, lines = [] }: { parts: Part[]; lines?: Parameter[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table
        aria-label="设备部件与线路参数"
        className="data-table [&_td:last-child]:max-w-48 [&_td:last-child]:wrap-anywhere [&_td:last-child]:whitespace-normal [&_tr>:first-child:not([colspan])]:text-right [&_tr>:nth-child(5)]:text-right"
      >
        <thead>
          <tr>
            <th>序号</th>
            <th>部件/参数名称</th>
            <th>部件型号/参数值</th>
            <th>类别</th>
            <th>数量</th>
            <th>计量单位</th>
            <th>生产厂家</th>
          </tr>
        </thead>
        <tbody>
          {!parts.length && !lines.length && (
            <tr>
              <td colSpan={7} className="text-muted-foreground text-center">
                暂无数据
              </td>
            </tr>
          )}
          {parts.map((part, index) => (
            <tr key={part.id}>
              <td>{index + 1}</td>
              <td className="min-w-28 wrap-anywhere whitespace-normal">
                {part.name}
                <p className="text-muted-foreground text-xs">编号 {part.id}</p>
                {part.serialNumber && <p className="text-muted-foreground text-xs">序列号 {part.serialNumber}</p>}
              </td>
              <td className="min-w-48 wrap-anywhere whitespace-pre-wrap">
                <p>型号　{part.model || "—"}</p>
                {part.properties?.map((row) => (
                  <p key={row.name}>
                    {row.name}　{row.value} {row.unit}
                    <ParameterSource row={row} />
                  </p>
                ))}
              </td>
              <td>部件</td>
              <td>{part.quantity ?? "—"}</td>
              <td>{part.unit ?? "—"}</td>
              <td>{part.manufacturer ?? "—"}</td>
            </tr>
          ))}
          {lines.map((row, index) => (
            <tr key={JSON.stringify([row.lineId, row.name])}>
              <td>{parts.length + index + 1}</td>
              <td className="min-w-28 wrap-anywhere whitespace-normal">
                {row.name}
                {row.lineId && <p className="text-muted-foreground text-xs">关联线路 {row.lineId}</p>}
              </td>
              <td className="min-w-40 wrap-anywhere whitespace-pre-wrap">
                {row.value}
                <ParameterSource row={row} />
              </td>
              <td>{row.lineId ? "线路参数" : "参数"}</td>
              <td>—</td>
              <td>{row.unit || "—"}</td>
              <td>—</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// 仅用于单独的样例预览，不填入所选设备或统计。
const examplePart: Part = {
  id: "虚构部件甲",
  deviceId: "虚构开关柜",
  name: "虚构开关单元",
  model: "DEMO-SW",
  serialNumber: "",
  manufacturer: "虚构开关厂",
  quantity: 1,
  unit: "套",
  properties: [
    { name: "额定电压", value: 12, unit: "kV" },
    { name: "主母线电流", value: 1600, unit: "A" },
    { name: "额定频率", value: 50, unit: "Hz" },
    { name: "额定电流", value: 630, unit: "A" },
    { name: "额定短时耐受电流/持续时间", value: "20 kA / 3 s", unit: "" },
    { name: "额定峰值耐受电流", value: 50, unit: "kA" },
    { name: "隔离开关合母线转换电流", value: 480, unit: "A" },
    { name: "机构功率", value: 120, unit: "W" },
    { name: "电机额定电压", value: "DC 110", unit: "V" },
    { name: "分合闸线圈额定电压", value: "DC 110", unit: "V" },
    { name: "断路器额定压力", value: 0.42, unit: "MPa" },
    { name: "断路器最低功能压力", value: 0.317, unit: "MPa" },
    { name: "母线隔室气体额定压力", value: 0.286, unit: "MPa" },
    { name: "额定操作顺序", value: "分 — 0.3 s — 合分 — 180 s — 合分", unit: "" },
    { name: "额定短时工频耐受电压", value: 42, unit: "kV" },
    { name: "额定雷电冲击电压", value: 75, unit: "kV" },
    { name: "生产日期", value: "2025-04", unit: "" },
  ],
};
const exampleLine: Parameter[] = [
  { name: "线路类型", value: "虚构集电线路", unit: "" },
  { name: "接线方式", value: "单回路", unit: "" },
  { name: "线路电压等级（千伏）", value: 10, unit: "kV" },
  { name: "线径大小（平方毫米）", value: 95, unit: "mm²" },
  { name: "导线的种类", value: "铝绞线", unit: "" },
  { name: "杆塔类型", value: "钢管杆", unit: "" },
  { name: "杆塔基数", value: 16, unit: "基" },
  { name: "电缆", value: "交联绝缘电缆", unit: "" },
  { name: "线路长度（公里）", value: 1.8, unit: "km" },
  { name: "线路地形地貌", value: "缓坡与平地", unit: "" },
];

export function ComponentExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        部件铭牌与线路参数 · 虚构示例
      </Button>
      {open && (
        <PreviewDialog title="部件铭牌与线路参数 · 独立虚构样例" onClose={() => setOpen(false)}>
          <div className="bg-card space-y-3 p-4 text-sm">
            <p className="text-muted-foreground">
              样例仅演示资料格式，与当前设备无关联，不计入台账，禁止用于运行设定或现场作业。
            </p>
            <h3 className="panel-title">虚构开关柜 · 部件铭牌</h3>
            <ComponentRows parts={[examplePart]} />
            <h3 className="panel-title">虚构集电线路 · 线路参数</h3>
            <ComponentRows parts={[]} lines={exampleLine} />
          </div>
        </PreviewDialog>
      )}
    </>
  );
}
