import { FileSearch } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { targetNames } from "../assets/plant-nodes";
import { focusDirectoryTitle } from "../organization/directory-actions";
import type { ManualRow } from "./register-manual";
import type { DeviceRow } from "./register-rows";
import type { RegisterRow } from "./registration";

export function impactTarget(stationId: string, row?: DeviceRow | ManualRow, record?: RegisterRow | ManualRow) {
  if (
    row?.source !== "connected" ||
    row.stationId !== stationId ||
    !row.id ||
    !record ||
    "source" in record ||
    record.stationId !== stationId ||
    record.id !== row.id ||
    typeof record.assetCode !== "string" ||
    !record.assetCode.trim() ||
    !Number.isSafeInteger(record.version) ||
    record.version < 1
  )
    return;
  return {
    stationId,
    deviceId: row.id,
    deviceName: row.name,
    assetCode: record.assetCode,
    registerVersion: record.version,
    runState: record.operating?.runState ?? "未登记",
  };
}

type Target = NonNullable<ReturnType<typeof impactTarget>>;
const groups = [
  ["defects", "缺陷", { 在办: "active", 已归档: "archived", 已撤回: "withdrawn" }],
  ["tasks", "巡检任务", { 在办: "active", 已归档: "archived", 已撤派: "withdrawn" }],
  ["standards", "巡检标准", { 可新引用: "current", 已停新引: "stopped", 仅历史: "previousOnly" }],
  [
    "plans",
    "巡检方案",
    { 启用: "enabled", 暂停: "paused", 其中沿用已停标准: "usingStopped", 已移出: "removed", 仅历史: "previousOnly" },
  ],
] as const;
type Counts = { coverage: "direct" | "partial" | "unverified"; [key: string]: string | number | null };
type Fact<T> = ({ coverage: "direct" } & T) | { coverage: "unverified" };
type Impact = Target &
  Partial<Record<(typeof groups)[number][0], Counts>> & {
    source: "connected";
    readOnly: true;
    retirementSupported: false;
    scopeLimited: boolean;
    position?: Fact<{ areaId: string; version: number; marked: boolean; locked: boolean }>;
    positionRecord?: Fact<{ present: boolean; version: number }>;
    plantAssignment?: Fact<{
      state: "assigned" | "released" | "unassigned";
      version: number;
      kind?: keyof typeof targetNames;
    }>;
    components?: Fact<{ count: number }>;
  };

const unknown = "未核实";

function referenceCount(group: Counts, key: string) {
  const value = group[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return unknown;
  if (group.coverage === "direct") return String(value);
  return group.coverage === "partial" && value > 0 ? `至少 ${value}` : unknown;
}

function assignmentText(assignment: Impact["plantAssignment"]) {
  if (assignment?.coverage !== "direct") return unknown;
  const { state, version, kind } = assignment;
  if (state === "unassigned" && version === 0) return "未登记 · 沿用原分区";
  if (!Number.isSafeInteger(version) || version < 1) return unknown;
  if (state === "released") return `已解除 · V${version} · 回到原分区`;
  if (state === "assigned" && kind && Object.hasOwn(targetNames, kind))
    return `已归属 · ${targetNames[kind]} · V${version}`;
  return unknown;
}

export function ImpactSummary({ target, data }: { target: Target; data: Impact }) {
  if (
    data?.source !== "connected" ||
    data.readOnly !== true ||
    data.retirementSupported !== false ||
    data.stationId !== target.stationId ||
    data.deviceId !== target.deviceId ||
    data.deviceName !== target.deviceName ||
    data.assetCode !== target.assetCode ||
    data.registerVersion !== target.registerVersion ||
    data.runState !== target.runState
  )
    return <p role="alert">未能核对本站设备及登记版本，请关闭后刷新台账。</p>;

  const { position, positionRecord, plantAssignment, components } = data;
  const facts = [
    ["设备原号", data.deviceId],
    ["内部资产编号", data.assetCode],
    ["台账登记版", `V${data.registerVersion}`],
    ["台账运行状态", data.runState],
  ];
  if (position) {
    const point =
      position.coverage === "direct" && Number.isSafeInteger(position.version) && position.version > 0
        ? position
        : undefined;
    const lock = point?.locked ? "已锁定" : "未锁定";
    facts.push(
      ["原分区", point?.areaId ?? unknown],
      [
        "图面标注",
        typeof point?.marked === "boolean" ? `${point.marked ? "已标注" : "未标注"} · V${point.version}` : unknown,
      ],
      ["位置锁", typeof point?.locked === "boolean" ? lock : unknown],
    );
  }
  if (positionRecord) {
    let value = unknown;
    if (positionRecord.coverage === "direct") {
      const { version, present } = positionRecord;
      if (present === false && version === 0) value = "未登记";
      if (present === true && Number.isSafeInteger(version) && version > 0) value = `已登记 · V${version}`;
    }
    facts.push(["独立位置资料", value]);
  }
  if (plantAssignment) facts.push(["厂站归属", assignmentText(plantAssignment)]);
  if (components) {
    const known = components.coverage === "direct" && Number.isSafeInteger(components.count) && components.count >= 0;
    facts.push(["挂接部件", known ? `${components.count} 条` : unknown]);
  }
  return (
    <div className="space-y-3 wrap-anywhere">
      <h3 className="font-medium">已接入设备 · {data.deviceName}</h3>
      <dl className="grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div className="flex justify-between gap-3" key={label}>
            <dt className="text-muted-foreground shrink-0">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1 border-t pt-3">
        <h3 className="font-medium">在用与历史引用</h3>
        {data.scopeLimited === true && <p>仅显示当前可查来源</p>}
        <p className="text-muted-foreground text-sm">仅计本站原号的直接引用。各组独立统计，其中项不重复计入。</p>
      </div>
      <dl className="space-y-2 text-sm">
        {groups.map(([key, name, fields]) => {
          const group = data[key];
          if (!group) return null;
          return (
            <div key={key} className="flex gap-4">
              <dt className="text-muted-foreground w-[4em] shrink-0">{name}</dt>
              <dd className="flex flex-wrap gap-x-4 gap-y-1">
                {group.coverage === "direct" || group.coverage === "partial"
                  ? Object.entries(fields).map(([label, field]) => (
                      <span key={field}>
                        {label} {referenceCount(group, field)}
                      </span>
                    ))
                  : unknown}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function ImpactRead({ target }: { target: Target }) {
  const { station, role } = useStation();
  const path =
    station.id === target.stationId
      ? stationPath(station.id, `assets/register/${encodeURIComponent(target.deviceId)}/impact`)
      : null;
  const result = useResource<Impact>(role, path);
  if (!path) return <p role="alert">请在当前站点重新选择设备。</p>;
  if (result.data === undefined) return <Pending {...result} />;
  return (
    <>
      <p className="wrap-anywhere">
        {station.name} · 站号 {station.id}
      </p>
      <ImpactSummary target={target} data={result.data} />
    </>
  );
}

export function ImpactButton({ target, inline = false }: { target?: Target; inline?: boolean }) {
  const unavailable = inline ? "本行退役影响暂不可查" : "请在本页勾选一台登记资料齐全的已接入设备";
  const label = target
    ? `退役影响 ${target.deviceName} · ${target.deviceId} · V${target.registerVersion}（只读）`
    : unavailable;
  return (
    <Dialog key={JSON.stringify(target)}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={inline ? "ghost" : "outline"}
          size="sm"
          title={label}
          aria-label={inline ? label : "退役影响（本页单选已接入设备，只读）"}
          disabled={!target}
        >
          {!inline && <FileSearch />} 退役影响
        </Button>
      </DialogTrigger>
      {target && (
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" onOpenAutoFocus={focusDirectoryTitle}>
          <DialogHeader>
            <DialogTitle tabIndex={-1}>退役影响（只读）</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              设备原号由接入目录管理，不能在台账退役。停运、位置锁定或未查到引用均不代表已退出接入。
            </DialogDescription>
          </DialogHeader>
          <ImpactRead target={target} />
          <DialogFooter showCloseButton />
        </DialogContent>
      )}
    </Dialog>
  );
}
