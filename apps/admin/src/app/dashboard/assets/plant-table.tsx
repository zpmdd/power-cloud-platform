import { type ComponentProps, useId, useLayoutEffect, useRef, useState } from "react";

import { LockKeyhole, LockKeyholeOpen, MapPin, Plus } from "lucide-react";
import { createPortal } from "react-dom";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOperation } from "@/hooks/use-resource";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useTableRows } from "../organization/list-tools";
import { RunState } from "./asset-run-state";
import {
  type Asset,
  assignPlantDevice,
  type ModelClass,
  type OpenDevice,
  pointFromPercent,
  positionDraft,
  positionLabel,
  savePosition,
} from "./assets";
import { bindingClass } from "./class-binding";
import { classLabels } from "./class-catalog";
import {
  memberPath,
  type PlantNode,
  plantTarget,
  type TargetDraft,
  targetKey,
  targetLabel,
  targetNames,
  validAssignment,
} from "./plant-nodes";
import {
  degreeLabel,
  plantRecord,
  type RecordAction,
  recordChange,
  recordDraft,
  saveRecord,
  validDegrees,
} from "./plant-record";
import { type ReleaseExpected, releaseUnavailable } from "./plant-release";
import { AssignmentHistory, ReleaseButton, ReleaseDialog } from "./plant-release-dialog";
import { RowAction, RowMore } from "./row-actions";

type Change = { item: Asset; action: "设置位置" | "位置锁定" | "位置解锁" | RecordAction };
type Props = {
  devices: Asset[];
  classes: ModelClass[];
  classification: boolean;
  ledger?: Asset[];
  node?: PlantNode;
  assignmentSlot: HTMLDivElement | null;
  assigned: (key: string) => void;
  released: (expected: ReleaseExpected) => void;
  operations: boolean;
  open: OpenDevice;
  locate: (id: string, target?: "map" | "positions") => void;
  binding: (id: string) => void;
  refresh: () => void;
  reportEdit: (notice?: string) => void;
};

export function assignmentLabel(item: Asset, withVersion = false) {
  const record = item.plantAssignment;
  const original = `${item.areaName}（原分区，未核定）`;
  if (!record || !validAssignment(record)) return original;
  if (record.released) return `${item.areaName}（原分区，已解除） · V${record.version}`;
  const label = record.target ? targetLabel(record.target) : original;
  return withVersion ? `${label} · V${record.version}` : label;
}

type AssignmentDraft = { preset?: TargetDraft; fixedPath?: string };

export function nodeAssignment(stationId: string, node?: PlantNode) {
  if (node?.areaId !== stationId || !node.preset) return;
  const fixedPath = memberPath(node);
  // 具名集电线可查成员，登记还须选到该线下的具体方阵。
  const preset = plantTarget(node.preset);
  if (fixedPath && preset) return { preset, fixedPath };
}

export function NodeAssignmentButton({
  node,
  stationId,
  multiple,
  begin,
}: {
  node?: PlantNode;
  stationId: string;
  multiple: boolean;
  begin: (button: HTMLButtonElement, draft: AssignmentDraft) => void;
}) {
  const hint = useId();
  const draft = nodeAssignment(stationId, node);
  return (
    <>
      <div className="mr-9 flex min-h-10 items-center @5xl/assets:mr-16">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-haspopup="dialog"
          aria-describedby={hint}
          disabled={!draft || multiple}
          onClick={(event) => {
            if (draft && !multiple) begin(event.currentTarget, draft);
          }}
        >
          <Plus />
          新增归属
        </Button>
      </div>
      <p id={hint} className="text-muted-foreground px-1.5 text-sm wrap-anywhere">
        {draft?.fixedPath ?? "仅限电压等级组、集电线路方阵或具名送出线路。"}
        {multiple && <span className="block">每次限登记一台设备。</span>}
      </p>
    </>
  );
}

function AssignmentDialog({
  focusTrigger,
  ledger,
  preset,
  fixedPath,
  initial,
  assigned,
  reportEdit,
  close,
}: AssignmentDraft &
  Pick<Props, "assigned" | "reportEdit"> & {
    ledger: Asset[];
    initial?: Asset;
    focusTrigger: (event: Event) => void;
    close: (reload: boolean) => void;
  }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const [device, selectDevice] = useState(initial?.id ?? "");
  const [draft, setDraft] = useState<TargetDraft>(preset ?? { kind: "" });
  const [confirmed, confirm] = useState(false);
  const item = ledger.find((row) => row.id === device && row.stationId === station.id);
  const target = plantTarget(draft);
  const previous = item?.plantAssignment?.target;
  const same = !!target && !!previous && targetKey(target) === targetKey(previous);
  const reload = !!failure && (failure.conflict || !!fixedPath);
  const disabled = role !== "operator" || busy || reload;
  const fieldClass = "h-9 w-full min-w-0 rounded-md border bg-background px-2";
  const id = useId();
  useLayoutEffect(() => {
    reportEdit(busy ? "正在登记设备归属，请稍候。" : "请先确认或取消设备台账绑定。");
    return () => reportEdit();
  }, [busy, reportEdit]);
  function cancel() {
    if (!busy) close(reload);
  }
  function field(key: "voltageKv" | "lineName" | "arrayName", label: string) {
    const names = new Set<string>();
    for (const row of ledger) {
      const value: TargetDraft | null | undefined = row.plantAssignment?.target;
      if (value?.kind !== draft.kind || (key === "arrayName" && value.lineName !== draft.lineName)) continue;
      const name = value[key];
      if (name) names.add(name);
    }
    return (
      <div className="min-w-0 space-y-1">
        <label htmlFor={id + key}>{label}</label>
        <Input
          id={id + key}
          required
          list={`${id}-${key}-options`}
          autoComplete="off"
          maxLength={key === "voltageKv" ? 8 : 40}
          placeholder={key === "voltageKv" ? "正数，最多四位整数和三位小数" : "最多 40 字，首尾不留空格"}
          inputMode={key === "voltageKv" ? "decimal" : "text"}
          value={draft[key] ?? ""}
          onChange={(e) => {
            confirm(false);
            setDraft({ ...draft, [key]: e.target.value, ...(key === "lineName" ? { arrayName: "" } : {}) });
          }}
        />
        <datalist id={`${id}-${key}-options`}>
          {[...names].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </div>
    );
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
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={focusTrigger}
      >
        <DialogHeader>
          <DialogTitle>{fixedPath ? "新增归属" : "绑定设备台账"}</DialogTitle>
          <DialogDescription>
            {station.name} · {station.id} · 仅调整接入设备归属，型号、厂家、位置和接线不变。
          </DialogDescription>
        </DialogHeader>
        <form
          id={id}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !confirmed || same || !target || !item) return;
            void execute(
              (signal) => assignPlantDevice(role, item, target, signal),
              (saved) => {
                toast.success(
                  `${item.name} · ${item.id} · 已登记至 ${fixedPath ?? targetLabel(target)} · V${saved.version}`,
                );
                close(false);
                assigned(targetKey(target));
              },
            );
          }}
        >
          <fieldset disabled={disabled} className="min-w-0 space-y-3">
            <label className="block space-y-1">
              本站设备
              <select
                className={fieldClass}
                required
                value={device}
                onChange={(event) => {
                  confirm(false);
                  selectDevice(event.currentTarget.value);
                }}
              >
                <option value="">请选择设备</option>
                {ledger.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name} · {row.id}
                  </option>
                ))}
              </select>
            </label>
            {item && <p className="text-muted-foreground wrap-anywhere">原归属 · {assignmentLabel(item, true)}</p>}
            {!fixedPath && (
              <>
                <label className="block space-y-1">
                  目标分组
                  <select
                    className={fieldClass}
                    required
                    value={draft.kind}
                    onChange={(event) => {
                      confirm(false);
                      setDraft({ kind: event.currentTarget.value });
                    }}
                  >
                    <option value="">请选择分组</option>
                    {Object.entries(targetNames).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.kind === "primary" && field("voltageKv", "电压等级（kV）")}
                {(draft.kind === "collector" || draft.kind === "outgoing") && field("lineName", "线路名")}
                {draft.kind === "collector" && field("arrayName", "方阵名")}
                {draft.kind && !target && [draft.voltageKv, draft.lineName, draft.arrayName].some(Boolean) && (
                  <p className="text-muted-foreground" role="status">
                    {draft.kind === "primary"
                      ? "电压须为正数，最多四位整数和三位小数。"
                      : "请补全分组资料，名称限 40 字且首尾不留空格。"}
                  </p>
                )}
              </>
            )}
            {target && (
              <p className="bg-muted rounded-md p-2 wrap-anywhere" role="status">
                {same ? "已属此组" : "目标归属"} · {fixedPath ?? targetLabel(target)}
              </p>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                required
                disabled={!item || !target || same}
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />
              已核对设备，确认仅保存本机虚构归属
            </label>
          </fieldset>
          <Failure failure={failure} />
          {reload && <p>关闭后重读设备归属，请核对设备编号和最新版本，勿重复提交。</p>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            取消
          </Button>
          <Button type="submit" form={id} disabled={disabled || !confirmed || same || !item || !target}>
            {busy ? "保存中…" : "确认绑定"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChangeDialog({
  change: { item, action },
  close,
  reportEdit,
  focusTrigger,
}: {
  change: Change;
  close: (reload: boolean) => void;
  reportEdit: Props["reportEdit"];
  focusTrigger: (event: Event) => void;
}) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const id = useId();
  const editing = action === "设置位置";
  const [draft, setDraft] = useState(() => positionDraft(item.position));
  const point = pointFromPercent(draft.x, draft.y, draft.reference);
  const recording = action === "设置经纬度" || action === "登记投运状态";
  const record = plantRecord(item);
  const [fields, setFields] = useState(() => recordDraft(record));
  const [confirmed, confirm] = useState(false);
  const patch = recording && recordChange(record, action, fields);
  const disabled = role !== "operator" || station.id !== item.stationId || busy || !!failure?.conflict;
  const canChangePosition = editing
    ? !item.locked && point && (point.x !== item.position?.x || point.y !== item.position?.y)
    : item.marked && item.locked !== (action === "位置锁定");
  const lockLabel = action === "位置锁定" ? "确认锁定" : "确认解锁";
  const submitLabel = recording || editing ? "确认保存" : lockLabel;
  const canSubmit = recording ? !item.locked && confirmed && !!patch : canChangePosition;
  useLayoutEffect(() => {
    reportEdit(busy ? "正在保存，请稍候。" : `请先确认或取消“${action}”。`);
    return () => reportEdit();
  }, [action, busy, reportEdit]);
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
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={focusTrigger}
      >
        <DialogHeader>
          <DialogTitle>
            {action} · {item.name}
          </DialogTitle>
          <DialogDescription>
            {item.id} · {item.areaName} · 位置 V{item.version} ·{" "}
            {recording ? `资料 V${record?.version}` : positionLabel(item)}
          </DialogDescription>
        </DialogHeader>
        <form
          id={id}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !canSubmit) return;
            if (recording) {
              if (!patch) return;
              void execute(
                (signal) => saveRecord(role, item, patch, confirmed, signal),
                (saved) => {
                  toast.success(`${item.name} · 虚构资料已保存 · V${saved.version}`);
                  close(true);
                },
              );
              return;
            }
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
          {recording && (
            <fieldset className="min-w-0 space-y-3" disabled={disabled || item.locked}>
              {action === "设置经纬度" ? (
                <>
                  <p className="text-muted-foreground">经纬度仅作虚构登记，最多 6 位小数，不定位或换算图面坐标。</p>
                  {(["longitude", "latitude"] as const).map((axis) => (
                    <div key={axis} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
                      <label htmlFor={id + axis}>
                        <span className="text-destructive">*</span> {axis === "longitude" ? "经度" : "纬度"}（°）
                      </label>
                      <Input
                        required
                        id={id + axis}
                        placeholder={axis === "longitude" ? "−180 至 180" : "−90 至 90"}
                        autoComplete="off"
                        inputMode="decimal"
                        maxLength={11}
                        value={fields[axis]}
                        onChange={(event) => {
                          confirm(false);
                          setFields({ ...fields, [axis]: event.target.value });
                        }}
                      />
                    </div>
                  ))}
                  {fields.longitude && fields.latitude && !validDegrees(fields.longitude, fields.latitude) && (
                    <p role="alert" className="text-destructive">
                      经度须在 −180° 至 180°、纬度在 −90° 至 90° 之间，最多 6 位小数。
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-muted-foreground">仅更新投运登记，不控制设备，不修改告警、投运日期或型号样本。</p>
                  <label className="flex items-center gap-3">
                    投运状态
                    <select
                      required
                      className="bg-background h-9 flex-1 rounded-md border px-2"
                      value={fields.operation}
                      onChange={(event) => {
                        confirm(false);
                        setFields({ ...fields, operation: event.target.value });
                      }}
                    >
                      <option value="" disabled>
                        请选择
                      </option>
                      <option>在运</option>
                      <option>未投运</option>
                    </select>
                  </label>
                </>
              )}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  required
                  checked={confirmed}
                  disabled={!patch}
                  onChange={(event) => confirm(event.target.checked)}
                />
                已核对设备，确认仅保存本机虚构资料
              </label>
            </fieldset>
          )}
          {editing && (
            <>
              <p className="text-muted-foreground text-sm">左上角为原点，每轴 0–100%，最多 6 位小数。</p>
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
          )}
          {!recording && !editing && (
            <p className="text-sm">
              {action === "位置锁定" ? "锁定后无法移动或清除标注。" : "解锁后可移动或清除标注。"}位置坐标保持不变。
            </p>
          )}
          <Failure failure={failure} />
          {failure?.conflict && <p className="text-sm">关闭后将重读设备，请核对最新资料与位置。</p>}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            取消
          </Button>
          <Button type="submit" form={id} disabled={disabled || !canSubmit}>
            {busy ? "保存中…" : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PlantAction({
  action,
  deviceName,
  classification,
  operations,
  title,
  ...props
}: ComponentProps<typeof Button> & {
  action: "查看" | "地图定位" | RecordAction;
  deviceName: string;
  classification?: boolean;
  operations?: boolean;
}) {
  const isView = action === "查看";
  const label = isView ? `${deviceName} 台账详情` : `${action} ${deviceName}`;
  if (classification || props.disabled || action === "登记投运状态" || (action === "地图定位" && !operations)) {
    return <Button {...props} aria-label={label} title={title} />;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button {...props} aria-label={label} />
      </TooltipTrigger>
      <TooltipContent side="top">{action}</TooltipContent>
    </Tooltip>
  );
}

export function PlantTable(props: Props) {
  const { visible, pager } = useTableRows(props.devices, {});
  const start = props.devices.indexOf(visible[0]);
  return (
    <>
      <PageRows
        key={JSON.stringify(
          visible.map((row) => [row.id, row.version, row.positionRecord?.version, row.plantAssignment?.version]),
        )}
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
  operations,
  ledger,
  node,
  assignmentSlot,
  assigned,
  released,
  open,
  locate,
  binding,
  refresh,
  reportEdit,
}: Props & { start: number }) {
  const { role, station, changeNotice } = useStation();
  const [checked, check] = useState<string[]>([]);
  const [change, setChange] = useState<Change>();
  const [assigning, setAssigning] = useState<AssignmentDraft>();
  const [releasing, setReleasing] = useState<Asset>();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const operator = role === "operator";
  const showClass = classification || (operations && classes.length > 0);
  const selected = checked.length === 1 ? devices.find((row) => row.id === checked[0]) : undefined;
  const all = devices.length > 0 && checked.length === devices.length;
  const labels = classLabels(classes);
  const canBind = selected && bindingClass(classes, selected);
  const canReview = classification && operator && ledger && devices.some((row) => !releaseUnavailable(row));
  function focusTrigger(event: Event) {
    restoreButtonFocus(trigger.current, event);
  }
  function beginAssignment(button: HTMLButtonElement, draft: AssignmentDraft) {
    if (changeNotice) return toast.warning(changeNotice);
    trigger.current = button;
    setAssigning(draft);
  }
  function review(item: Asset, button: HTMLButtonElement) {
    if (!canReview || releaseUnavailable(item) || assigning || change || releasing) return;
    trigger.current = button;
    setReleasing(item);
  }
  function edit(item: Asset, action: Change["action"], button: HTMLButtonElement) {
    trigger.current = button;
    setChange({ item, action });
  }
  return (
    <>
      {classification &&
        operator &&
        assignmentSlot &&
        !!ledger?.length &&
        createPortal(
          <NodeAssignmentButton
            node={node}
            stationId={station.id}
            multiple={checked.length > 1}
            begin={beginAssignment}
          />,
          assignmentSlot,
        )}
      {!operations && (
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
          {classification && operator && (
            <Button
              size="sm"
              variant="outline"
              disabled={!ledger?.length || checked.length > 1}
              onClick={(event) => beginAssignment(event.currentTarget, { preset: node?.preset })}
            >
              绑定设备台账
            </Button>
          )}
          {classification && (
            <Button size="sm" variant="outline" disabled={!canBind} onClick={() => selected && binding(selected.id)}>
              {operator ? "绑定模型分类" : "分类绑定详情"}
            </Button>
          )}
          {classification &&
            operator &&
            (canReview ? (
              <ReleaseButton selected={selected} review={review} />
            ) : (
              <span className="text-muted-foreground text-xs">
                {ledger ? "本页没有可解除的厂站归属，原分区和固定节点保留。" : "整站归属资料未核清，暂不能解除。"}
              </span>
            ))}
          <span className="text-muted-foreground text-xs" role="status">
            本页已选 {checked.length} 台
          </span>
        </div>
      )}
      <div className="overflow-x-auto">
        <table
          className="data-table min-w-[748px] [&_td]:px-2 [&_td:not(:last-child)]:max-w-44 [&_td:not(:last-child)]:wrap-anywhere [&_td:not(:last-child)]:whitespace-normal [&_th]:px-2 [&_th]:whitespace-normal"
          aria-label={operations ? "设备清单" : "节点设备位置"}
        >
          <thead>
            <tr>
              {operations ? (
                <th className="hidden @3xl:table-cell">设备间隔编码</th>
              ) : (
                <>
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
                  <th className="text-right">序号</th>
                </>
              )}
              <th>设备名称</th>
              <th>设备类型</th>
              {operations ? (
                <>
                  <th>设备型号</th>
                  <th className="hidden @3xl:table-cell">型号厂家</th>
                  <th>投运状态（登记值）</th>
                  <th>告警状态</th>
                </>
              ) : (
                <>
                  <th>经纬度</th>
                  <th>站内相对位置</th>
                </>
              )}
              <th>位置标注</th>
              <th>位置锁定</th>
              {showClass && <th>模型分类</th>}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {devices.map((item, index) => {
              const category = bindingClass(classes, item);
              const marked = checked.includes(item.id);
              const record = plantRecord(item);
              const action = operations ? "登记投运状态" : "设置经纬度";
              const blocked = (!record && "未提供设备资料") || (item.locked && "请先解锁位置");
              const extra = operator && !operations && (
                <>
                  <RowAction
                    label={`设置站内相对位置 ${item.name}`}
                    title={item.locked ? "请先解锁位置" : "设置站内相对位置"}
                    disabled={item.locked}
                    dialog
                    choose={(button) => edit(item, "设置位置", button)}
                  >
                    设置位置
                  </RowAction>
                  {canReview && <ReleaseButton row={item} review={review} />}
                </>
              );
              return (
                <tr key={item.id} aria-selected={marked}>
                  {operations ? (
                    <td className="hidden @3xl:table-cell">{item.bayCode?.trim() ? item.bayCode : "—"}</td>
                  ) : (
                    <>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`选择 ${item.name} ${item.id}`}
                          checked={marked}
                          onChange={() =>
                            check(marked ? checked.filter((id) => id !== item.id) : [...checked, item.id])
                          }
                        />
                      </td>
                      <td className="text-right">{start + index + 1}</td>
                    </>
                  )}
                  <td>
                    <button
                      type="button"
                      className="text-(--series-primary) hover:underline"
                      onClick={() => open(item.id)}
                    >
                      {item.name}
                    </button>
                    <p className="text-muted-foreground text-xs">{item.id}</p>
                    <p className="text-muted-foreground mt-1 max-w-52 text-xs wrap-anywhere whitespace-normal">
                      归属 ·{" "}
                      {classification && !validAssignment(item.plantAssignment)
                        ? `${item.areaName}（归属资料未提供或不完整）`
                        : assignmentLabel(item)}
                    </p>
                    {classification && <AssignmentHistory item={item} />}
                    {operations && item.bayCode && (
                      <p className="text-muted-foreground text-xs @3xl:hidden">间隔 {item.bayCode}</p>
                    )}
                  </td>
                  <td>
                    {item.type}
                    {operations && (
                      <>
                        <p className="text-muted-foreground text-xs">{item.areaName}</p>
                        <button
                          type="button"
                          className="text-xs text-(--series-primary) hover:underline"
                          aria-label={`${item.id} 设备部件 · ${item.componentCount} 件`}
                          onClick={() => open(item.id, "components")}
                        >
                          {item.componentCount} 个部件
                        </button>
                      </>
                    )}
                  </td>
                  {operations ? (
                    <>
                      <td>
                        <button
                          type="button"
                          className="text-(--series-primary) hover:underline"
                          aria-label={`${item.id} 型号参数 · ${item.model}`}
                          onClick={() => open(item.id, "parameters")}
                        >
                          {item.model}
                        </button>
                        <p className="text-muted-foreground text-xs @3xl:hidden">{item.manufacturer || "—"}</p>
                      </td>
                      <td className="hidden @3xl:table-cell">{item.manufacturer || "—"}</td>
                      <td>{record ? (record.operation ?? "—") : "未提供"}</td>
                      <td>
                        <RunState status={item.status} />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="hover:underline"
                          aria-label={`${item.name} 查看站内位置`}
                          onClick={() => locate(item.id)}
                        >
                          {item.marked ? "已标注" : "未标注"}
                        </button>
                        {item.marked && <p className="text-muted-foreground text-xs">{positionLabel(item)}</p>}
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="tabular-nums">{degreeLabel(record)}</td>
                      <td>{item.marked ? positionLabel(item) : "—"}</td>
                      <td>{item.marked ? "已标注" : "未标注"}</td>
                    </>
                  )}
                  <td>{item.locked ? "已锁定" : "未锁定"}</td>
                  {showClass && (
                    <td>
                      {category || (operations && item.binding) ? (
                        <button
                          type="button"
                          className="text-(--series-primary) hover:underline"
                          onClick={() => binding(item.id)}
                        >
                          {category ? labels(category) : item.binding?.modelClassId}
                          {operations && <span className="block text-xs">分类绑定</span>}
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  <td className="text-right">
                    {operations && (
                      <PlantAction
                        size="sm"
                        variant="ghost"
                        action="查看"
                        deviceName={item.name}
                        onClick={() => open(item.id)}
                      >
                        查看
                      </PlantAction>
                    )}
                    {operator && (
                      <PlantAction
                        size="sm"
                        variant="ghost"
                        title={blocked || action}
                        action={action}
                        deviceName={item.name}
                        classification={classification}
                        disabled={!!blocked}
                        onClick={(event) => edit(item, action, event.currentTarget)}
                      >
                        {operations ? "投运" : "经纬度"}
                      </PlantAction>
                    )}
                    {item.marked && operations && operator ? (
                      <RowMore label={`${item.name} · ${item.id}`}>
                        <RowAction label={`地图定位 ${item.name}`} choose={() => locate(item.id, "map")}>
                          地图定位
                        </RowAction>
                      </RowMore>
                    ) : (
                      item.marked && (
                        <PlantAction
                          size="sm"
                          variant="ghost"
                          title="地图定位"
                          action="地图定位"
                          deviceName={item.name}
                          operations={operations}
                          onClick={() => locate(item.id, "map")}
                        >
                          定位
                        </PlantAction>
                      )
                    )}
                    {extra &&
                      (item.marked || (canReview && !releaseUnavailable(item)) ? (
                        <RowMore label={`${item.name} · ${item.id}`}>{extra}</RowMore>
                      ) : (
                        extra
                      ))}
                    {!operations && !operator && !item.marked && "—"}
                  </td>
                </tr>
              );
            })}
            {!devices.length && (
              <tr>
                <td
                  colSpan={(operations ? 10 : 9) + Number(showClass)}
                  className="text-muted-foreground py-6 text-center"
                >
                  当前节点没有符合条件的设备
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {releasing && ledger && (
        <ReleaseDialog
          focusTrigger={focusTrigger}
          item={releasing}
          ledger={ledger}
          reportEdit={reportEdit}
          close={(reload) => {
            setReleasing(undefined);
            if (reload) refresh();
          }}
          saved={(expected) => {
            check([]);
            setReleasing(undefined);
            released(expected);
          }}
        />
      )}
      {assigning && ledger && (
        <AssignmentDialog
          focusTrigger={focusTrigger}
          ledger={ledger}
          {...assigning}
          initial={selected}
          reportEdit={reportEdit}
          assigned={assigned}
          close={(reload) => {
            setAssigning(undefined);
            if (reload) refresh();
          }}
        />
      )}
      {change && (
        <ChangeDialog
          change={change}
          reportEdit={reportEdit}
          focusTrigger={focusTrigger}
          close={(reload) => {
            setChange(undefined);
            if (reload) refresh();
          }}
        />
      )}
    </>
  );
}
