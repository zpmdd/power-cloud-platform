import { useId, useLayoutEffect, useRef, useState } from "react";

import { LocateFixed, LockKeyhole, LockKeyholeOpen, MapPin, PencilLine } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useOperation } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import { type Asset, type ModelClass, pointFromPercent, positionDraft, positionLabel, savePosition } from "./assets";
import { bindingClass } from "./class-binding";
import { classLabels } from "./class-catalog";

type Change = { item: Asset; action: "设置位置" | "位置锁定" | "位置解锁" };
type Props = {
  devices: Asset[];
  classes: ModelClass[];
  classification: boolean;
  unavailable?: boolean;
  open: (id: string) => void;
  locate: (id: string, target?: "map" | "positions") => void;
  binding: (id: string) => void;
  refresh: () => void;
  reportEdit: (notice?: string) => void;
};

function ChangeDialog({
  change: { item, action },
  close,
  reportEdit,
  focusTrigger,
}: {
  change: Change;
  close: (reload: boolean) => void;
  reportEdit: Props["reportEdit"];
  focusTrigger: () => void;
}) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const id = useId();
  const editing = action === "设置位置";
  const [draft, setDraft] = useState(() => positionDraft(item.position));
  const point = pointFromPercent(draft.x, draft.y, draft.reference);
  const disabled = role !== "operator" || station.id !== item.stationId || busy || !!failure?.conflict;
  const canSubmit = editing
    ? !item.locked && point && (point.x !== item.position?.x || point.y !== item.position?.y)
    : item.marked && item.locked !== (action === "位置锁定");
  useLayoutEffect(() => {
    reportEdit(busy ? "正在保存位置，请稍候。" : "请先确认或取消设备位置操作。");
    return () => reportEdit();
  }, [busy, reportEdit]);
  function cancel() {
    if (!busy) close(Boolean(failure?.conflict));
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusTrigger();
        }}
      >
        <DialogHeader>
          <DialogTitle className="pr-7 wrap-anywhere">
            {item.name} · {action}
          </DialogTitle>
          <DialogDescription>
            {item.id} · {item.areaName} · V{item.version} · {positionLabel(item)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !canSubmit) return;
            const update = editing ? point : { locked: action === "位置锁定" };
            if (!update) return;
            void execute(
              (signal) => savePosition(role, item, update, signal),
              (saved) => {
                toast.success(`${saved.name} · ${action}已保存 · V${saved.version}`);
                close(true);
              },
            );
          }}
        >
          {editing ? (
            <>
              <p className="text-muted-foreground text-sm">
                虚构站内相对位置，左上角为原点。每轴 0–100%，最多 6 位小数。
              </p>
              {(["x", "y"] as const).map((axis) => (
                <div key={axis} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
                  <label htmlFor={id + axis} className="text-sm">
                    <span className="text-destructive">*</span> {axis === "x" ? "X 向右" : "Y 向下"}（%）
                  </label>
                  <Input
                    required
                    id={id + axis}
                    inputMode="decimal"
                    maxLength={16}
                    disabled={disabled}
                    value={draft[axis]}
                    onChange={(event) => setDraft({ ...draft, [axis]: event.target.value })}
                  />
                </div>
              ))}
              {draft.x && draft.y && !point && (
                <p role="alert" className="text-destructive text-sm">
                  请核对两个轴的百分比与小数位。
                </p>
              )}
            </>
          ) : (
            <p className="text-sm">确认对上方这一台设备执行{action}？位置坐标保持不变。</p>
          )}
          <Failure failure={failure} />
          {failure?.conflict && <p className="text-sm">关闭后将重读设备，请核对最新位置。</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              取消
            </Button>
            <Button type="submit" disabled={disabled || !canSubmit}>
              {busy ? "保存中…" : "确定"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PlantTable(props: Props) {
  const { visible, pager } = useTableRows(props.devices, {});
  const start = props.devices.indexOf(visible[0]);
  return (
    <>
      <PageRows
        key={JSON.stringify(visible.map((row) => [row.id, row.version]))}
        {...props}
        devices={visible}
        start={start}
      />
      {pager}
    </>
  );
}

function PageRows({
  devices,
  start,
  classes,
  classification,
  unavailable,
  open,
  locate,
  binding,
  refresh,
  reportEdit,
}: Props & { start: number }) {
  const { role } = useStation();
  const [checked, check] = useState<string[]>([]);
  const [change, setChange] = useState<Change>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const operator = role === "operator";
  const selected = checked.length === 1 ? devices.find((row) => row.id === checked[0]) : undefined;
  const all = devices.length > 0 && checked.length === devices.length;
  const labels = classLabels(classes);
  const canBind = selected && bindingClass(classes, selected);
  function edit(item: Asset, action: Change["action"], button: HTMLButtonElement) {
    trigger.current = button;
    setChange({ item, action });
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-y px-4 py-2">
        {classification && operator && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={!selected?.marked || selected.locked}
              onClick={(event) => selected && edit(selected, "位置锁定", event.currentTarget)}
            >
              <LockKeyhole />
              位置锁定
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!selected?.locked}
              onClick={(event) => selected && edit(selected, "位置解锁", event.currentTarget)}
            >
              <LockKeyholeOpen />
              位置解锁
            </Button>
          </>
        )}
        <Button size="sm" disabled={!selected} onClick={() => selected && locate(selected.id)}>
          <MapPin />
          设备位置标注
        </Button>
        {classification && (
          <Button size="sm" variant="outline" disabled={!canBind} onClick={() => selected && binding(selected.id)}>
            {operator ? "绑定模型分类" : "分类绑定详情"}
          </Button>
        )}
        <span className="text-muted-foreground text-xs" role="status">
          本页已选 {checked.length} 台 · 请单选操作{!operator && " · 只读"}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table whitespace-nowrap" aria-label="节点设备位置">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="全选本页设备"
                  checked={all}
                  disabled={!devices.length}
                  ref={(box) => {
                    if (box) box.indeterminate = !all && checked.length > 0;
                  }}
                  onChange={() => check(all ? [] : devices.map((item) => item.id))}
                />
              </th>
              <th>序号</th>
              <th>设备名称</th>
              <th>设备类型</th>
              <th>站内位置（虚构）</th>
              <th>位置标注</th>
              <th>位置锁定</th>
              {classification && <th>模型分类</th>}
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((item, index) => {
              const category = bindingClass(classes, item);
              const marked = checked.includes(item.id);
              return (
                <tr key={item.id} className={marked ? "bg-(--series-primary)/8" : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`选择 ${item.name} ${item.id}`}
                      checked={marked}
                      onChange={() => check(marked ? checked.filter((id) => id !== item.id) : [...checked, item.id])}
                    />
                  </td>
                  <td>{start + index + 1}</td>
                  <td>
                    <button
                      type="button"
                      className="text-(--series-primary) hover:underline"
                      onClick={() => open(item.id)}
                    >
                      {item.name}
                    </button>
                    <p className="text-muted-foreground text-xs">{item.id}</p>
                  </td>
                  <td>{item.type}</td>
                  <td>{item.marked ? positionLabel(item) : "—"}</td>
                  <td>{item.marked ? "已标注" : "未标注"}</td>
                  <td>{item.locked ? "已锁定" : "未锁定"}</td>
                  {classification && (
                    <td>
                      {category ? (
                        <button
                          type="button"
                          className="text-(--series-primary) hover:underline"
                          onClick={() => binding(item.id)}
                        >
                          {labels(category)}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  <td>
                    {item.marked && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="text-(--series-secondary)"
                        title="地图定位"
                        aria-label={`地图定位 ${item.name}`}
                        onClick={() => locate(item.id, "map")}
                      >
                        <LocateFixed />
                      </Button>
                    )}
                    {operator && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title={item.locked ? "请先解锁位置" : "设置站内相对位置"}
                        aria-label={`设置站内相对位置 ${item.name}`}
                        disabled={item.locked}
                        onClick={(event) => edit(item, "设置位置", event.currentTarget)}
                      >
                        <PencilLine />
                      </Button>
                    )}
                    {!operator && !item.marked && "—"}
                  </td>
                </tr>
              );
            })}
            {!devices.length && (
              <tr>
                <td colSpan={classification ? 9 : 8} className="text-muted-foreground py-6 text-center">
                  {unavailable ? "未提供节点归属" : "当前节点没有符合条件的设备"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {change && (
        <ChangeDialog
          change={change}
          reportEdit={reportEdit}
          focusTrigger={() => trigger.current?.focus({ preventScroll: true })}
          close={(reload) => {
            setChange(undefined);
            if (reload) refresh();
          }}
        />
      )}
    </>
  );
}
