import { isValidElement, type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { Camera } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { InspectionObject, Plan } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import type { DispatchCounts } from "../plans/dispatch-counts";
import { RowMore } from "../plans/row-more";
import { resumeTaskFocus } from "../tasks/_components/task-focus";

export const inputTypes = { choice: "单选", multiChoice: "多选", number: "数值", text: "文本" };
export const displayTypes = { check: "勾选", dropdown: "下拉" };

export type CheckItem = {
  inspectionObject?: InspectionObject;
  target: string;
  name: string;
  project?: string;
  displayType?: keyof typeof displayTypes;
  photoMark?: boolean;
  standard: string;
  method: string;
  inputType: keyof typeof inputTypes;
  options: string[];
  example: string;
};
export type Reference = { id: string; version: number };
export type Revision = Reference & { role: "seed" | "operator"; reason: string; at: string };
type Framework = Revision & {
  stationId: string;
  referenceStopped?: boolean;
  name: string;
  inspectionType: string;
  inspectionAreas?: string[];
  groupName?: string;
  deviceType: string;
  sortOrder: number;
};
export type Standard = Framework & { items: CheckItem[] };
export type Configuration = Plan &
  Reference & {
    stationId: string;
    enabled: boolean;
    removed?: boolean;
    cycle: string;
    plannedExecutionCount?: number | null;
    workPlan: string;
    description?: string;
    bindings: Reference[];
  };
export type PlanDetail = Configuration & { standards: Standard[] };
export type PlanImpact = DispatchCounts & {
  plan: PlanDetail;
  previous: PlanDetail | null;
  updates: Standard[];
  stoppedReferences?: (Reference & { stoppedVersion: number; currentBinding: boolean })[];
  versionTaskCount: number;
  unversionedTaskCount: number;
  referenceCounts: (Reference & { taskCount: number })[];
};
export type Catalog = {
  stationId: string;
  deviceTypes: string[];
  plans: Configuration[];
  items: (Framework & { itemCount: number; canReference?: boolean })[];
};

export function canReference(row: Catalog["items"][number]) {
  // 旧目录没有可选标记，沿用有项目的标准。
  return !row.referenceStopped && row.itemCount > 0 && row.canReference !== false;
}

export function referenceStatus(row: Catalog["items"][number]) {
  if (row.referenceStopped) return "已停止新引用 · 原号只读";
  if (!row.itemCount) return "空框架 · 暂不可引用";
  return canReference(row) ? "可新引用" : "暂不可新引用";
}

export function Picker({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string | ReactElement | { label: string; textValue: string }>;
  change: (value: string) => void;
}) {
  const selected = options[value];
  const formatted = isValidElement(selected) ? selected : undefined;
  const title = typeof selected === "object" && "label" in selected ? selected.label : undefined;
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (Object.hasOwn(options, next)) change(next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        title={title}
        className={
          formatted
            ? "min-h-8 w-full min-w-0 py-1 text-left data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0"
            : "w-full min-w-0"
        }
      >
        <SelectValue placeholder={label}>
          {title !== undefined ? <span className="truncate whitespace-pre">{title}</span> : formatted}
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[min(26rem,90vw)]">
        {Object.entries(options).map(([key, option]) => {
          if (typeof option === "string" || isValidElement(option))
            return (
              <SelectItem key={key} value={key}>
                {option}
              </SelectItem>
            );
          return (
            <SelectItem
              key={key}
              value={key}
              title={option.label}
              textValue={option.textValue}
              className="[overflow-wrap:anywhere] whitespace-pre-wrap"
            >
              {option.label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

const moreButton = 'button[aria-haspopup="menu"]';

export function adjacentOrderButton(form: HTMLFormElement, index: number) {
  const buttons = form.querySelectorAll<HTMLButtonElement>(`[data-order-actions] ${moreButton}`);
  return buttons[index + 1] ?? buttons[index - 1] ?? form.querySelector<HTMLButtonElement>("[data-add-project]");
}

export function followOrderButton(button: HTMLButtonElement) {
  const target = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>("button:enabled") : button;
  if (!target) return;
  // 首尾行的原方向已禁用时，浏览器可能还没把焦点退回正文。
  if (button.disabled && button.ownerDocument.activeElement === button) target.focus({ preventScroll: true });
  else resumeTaskFocus(target);
  if (target.ownerDocument.activeElement === target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function OrderButtons<T>({
  removeId,
  removeHint = "保存后生效。",
  label,
  rows,
  index,
  update,
}: {
  removeId?: string;
  removeHint?: string;
  label: string;
  rows: T[];
  index: number;
  update: (rows: T[]) => void;
}) {
  const moving = useRef<{ index: number; button: HTMLButtonElement } | null>(null);
  useLayoutEffect(() => {
    const moved = moving.current;
    if (moved?.index !== index) return;
    moving.current = null;
    followOrderButton(moved.button);
  }, [index]);

  function move(offset: number, button: HTMLButtonElement) {
    const next = [...rows];
    const [entry] = next.splice(index, 1);
    next.splice(index + offset, 0, entry);
    moving.current = { index: index + offset, button };
    update(next);
  }
  function remove(trigger: HTMLButtonElement) {
    // 先把焦点交给仍保留的邻行。最后一条引用移除后由方案编辑器接焦。
    const target = trigger.form && adjacentOrderButton(trigger.form, index);
    target?.focus({ preventScroll: true });
    update(rows.filter((_, i) => i !== index));
    if (target) requestAnimationFrame(() => followOrderButton(target));
  }
  return (
    <fieldset
      data-order-actions=""
      aria-label={`${label}排序与移除`}
      id={removeId}
      tabIndex={removeId ? -1 : undefined}
      onFocus={(event) => {
        // 从外层“移除”进入时，保留原定位点和菜单自身的无障碍关联。
        if (event.currentTarget === event.target)
          event.currentTarget.querySelector<HTMLButtonElement>(moreButton)?.focus();
      }}
      className="text-primary flex min-w-0 flex-wrap items-center gap-1 [&_button]:px-2"
    >
      <Button
        type="button"
        size="sm"
        variant="ghost"
        title="上移"
        aria-label={`上移${label}`}
        disabled={index === 0}
        onClick={(event) => move(-1, event.currentTarget)}
      >
        上移
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        title="下移"
        aria-label={`下移${label}`}
        disabled={index === rows.length - 1}
        onClick={(event) => move(1, event.currentTarget)}
      >
        下移
      </Button>
      <RowMore row={label} actions={[{ label: "移除", name: `移除${label}`, hint: removeHint, select: remove }]} />
    </fieldset>
  );
}

export function objectKey(owner?: InspectionObject) {
  if (!owner) return "";
  return owner.kind === "device" ? `device:${owner.id}` : `area:${owner.name}`;
}

export function objectLabel(owner?: InspectionObject) {
  if (!owner) return "未归属";
  return owner.kind === "device" ? `设备 · ${owner.name}（${owner.id}）` : `区域 · ${owner.name}`;
}

export function projectName(item: CheckItem) {
  // 旧版缺字段沿用填报项名称，显式空字符串表示对象下直接列标准。
  return typeof item.project === "string" ? item.project.trim() : item.name;
}

export function fillLabel(item: CheckItem) {
  if (item.inputType === "choice" && item.displayType === "dropdown") return displayTypes.dropdown;
  if (item.inputType === "multiChoice" && item.displayType === "check") return displayTypes.check;
  return inputTypes[item.inputType];
}

export function FillKind({ item }: { item: CheckItem }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {fillLabel(item)}
      {item.photoMark === true && <Camera className="size-3.5" aria-label="相机标识" />}
    </span>
  );
}

export function FillType({ item }: { item: CheckItem }) {
  return (
    <>
      <div className="font-medium">
        <FillKind item={item} />
      </div>
      {item.options.length > 0 && (
        <div className="text-muted-foreground mt-1 text-xs">
          {item.displayType && `${inputTypes[item.inputType]} · `}
          {item.options.join("、")}
        </div>
      )}
    </>
  );
}

export function Items({ standard }: { standard: Standard }) {
  if (!standard.items.length) return <Empty>此版仅有标准框架，未登记巡视项目。</Empty>;
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="data-table min-w-[42rem] table-fixed" aria-label={`${standard.name}巡视项目`}>
        <thead>
          <tr>
            <th className="w-[24%]">巡视对象 / 项目</th>
            <th>巡视标准</th>
            <th>检查方法</th>
            <th className="w-[27%]">填报类型 / 选项</th>
          </tr>
        </thead>
        <tbody className="[overflow-wrap:anywhere] whitespace-normal">
          {standard.items.map((item, index) => (
            <tr key={JSON.stringify([objectKey(item.inspectionObject), item.target, item.name])} className="align-top">
              <td>
                <div className="text-muted-foreground text-xs">
                  {item.inspectionObject && <div>{objectLabel(item.inspectionObject)}</div>}
                  {item.target}
                  {item.project && ` / ${item.project}`}
                </div>
                <div className="mt-1 font-medium">
                  {index + 1}. {item.name}
                </div>
              </td>
              <td>{item.standard}</td>
              <td>{item.method}</td>
              <td>
                <FillType item={item} />
                {item.example && <div className="text-muted-foreground mt-1 text-xs">示例　{item.example}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type EditorActions = {
  returnFocus?: (event: Event) => void;
  close: () => void;
  reload: () => void;
  saved: (record: Reference & { name: string }) => void;
};

type ExpectedPlan = Pick<
  Configuration,
  "version" | "enabled" | "cycle" | "plannedExecutionCount" | "workPlan" | "bindings" | "description"
> &
  ({ id: string } | { name: string });

function matchesPlan(record: Configuration | null, expected: ExpectedPlan, stationId: string): record is Configuration {
  if (!record || typeof record.id !== "string" || !record.id.trim() || record.stationId !== stationId) return false;
  // 新建时编号由服务分配。修订时核对原编号和本版配置，工单累计数不属于配置。
  if ("id" in expected ? record.id !== expected.id : record.name !== expected.name) return false;
  return (
    record.version === expected.version &&
    record.enabled === expected.enabled &&
    record.cycle === expected.cycle &&
    (record.plannedExecutionCount ?? null) === (expected.plannedExecutionCount ?? null) &&
    typeof record.workPlan === "string" &&
    record.workPlan.trim() === expected.workPlan.trim() &&
    (record.description ?? "") === (expected.description ?? "") &&
    Array.isArray(record.bindings) &&
    record.bindings.length === expected.bindings.length &&
    expected.bindings.every(
      (ref, index) => ref.id === record.bindings[index]?.id && ref.version === record.bindings[index]?.version,
    )
  );
}

// 退出时比较原始输入，提交时仍使用去空白、转数值后的配置。
export function configurationDraft(body: Record<string, unknown>, reason: string, rawFields?: Record<string, string>) {
  return JSON.stringify({ ...body, ...rawFields, reason });
}

export function SaveDialog({
  title,
  detail,
  path,
  body,
  rawFields,
  expectedPlan,
  children,
  close,
  reload,
  saved,
  canSave = true,
  submitLabel = "保存配置",
  initialFocusId,
  returnFocus,
}: EditorActions & {
  title: string;
  detail: ReactNode;
  path: string;
  body: Record<string, unknown>;
  rawFields?: Record<string, string>;
  expectedPlan?: ExpectedPlan;
  children: ReactNode;
  canSave?: boolean;
  submitLabel?: string;
  initialFocusId?: string;
}) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const createPlan = path === "standards/plans";
  const create = path === "standards" || createPlan;
  const [reasonInput, setReasonInput] = useState(create ? title : "");
  const draft = configurationDraft(body, reasonInput, rawFields);
  const [initialDraft] = useState(draft);
  const { confirmDiscard, discardDialog } = useDiscardChanges(draft !== initialDraft);
  const [takenName, setTakenName] = useState<string>();
  const duplicate = createPlan && takenName === body.name;
  const allowed = role === "operator" && canSave && !busy && !failure?.conflict && !duplicate;

  async function save(signal: AbortSignal, payload: Record<string, unknown>) {
    const url = stationPath(station.id, path);
    if (!expectedPlan)
      return jsonRequest<Reference & { name: string }>(role, url, signal, {
        method: create ? "POST" : "PUT",
        body: payload,
      });

    const unconfirmed = createPlan
      ? "新建回执与本站方案不符，请重新加载并核对方案，避免重复创建。"
      : `保存回执与预期的本站方案 V${expectedPlan.version} 不符，请重新加载并核对方案，避免重复保存。`;
    let record: Configuration | null;
    try {
      record = await jsonRequest<Configuration | null>(role, url, signal, {
        method: createPlan ? "POST" : "PUT",
        body: payload,
      });
    } catch (error) {
      if (error instanceof SyntaxError) throw new ApiError(unconfirmed, 409);
      // 新建没有待更新的方案版本。同站重名允许直接改名，编辑冲突仍须重新加载。
      if (
        createPlan &&
        error instanceof ApiError &&
        error.status === 409 &&
        error.message === "本站已存在同名巡检方案"
      ) {
        setTakenName(String(payload.name));
        return;
      }
      if (createPlan && error instanceof ApiError && (error.status === 404 || error.status === 405))
        throw new ApiError("当前服务暂不支持新建巡检方案，已保留填写内容。请核对服务版本。", error.status);
      throw error;
    }
    if (!matchesPlan(record, expectedPlan, station.id)) throw new ApiError(unconfirmed, 409);
    return record;
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) confirmDiscard(close);
      }}
    >
      <DialogContent
        className="max-h-[92dvh] grid-rows-[auto_minmax(6rem,1fr)_auto] overflow-y-auto wrap-anywhere sm:max-w-3xl"
        showCloseButton={!busy}
        onCloseAutoFocus={returnFocus}
        onOpenAutoFocus={(event) => {
          const field = initialFocusId && document.getElementById(initialFocusId);
          if (!field) return;
          event.preventDefault();
          field.focus();
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            <span className="me-2">{station.name}</span>
            {detail}
          </DialogDescription>
        </DialogHeader>
        {/* 让下拉框的隐藏原生控件随表单滚动，避免撑高外层弹窗。 */}
        <form
          id="save-configuration"
          className="relative min-w-0 overflow-y-auto px-1 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!allowed) return;
            const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
            const payload = { ...body, reason };
            if (new TextEncoder().encode(JSON.stringify(payload)).length > 65536) {
              toast.error("内容超过 64 KB，请缩短说明或拆分标准");
              return;
            }
            void execute(
              (signal) => save(signal, payload),
              (record) => {
                if (!record) return;
                if (createPlan) {
                  toast.success(`巡检方案「${record.name}」已创建 · V${record.version}`, {
                    description: body.enabled
                      ? "方案已启用，尚未派单。请核对项目后手动生成任务。"
                      : "方案已停用，尚未派单。可在配置中启用。",
                  });
                  saved(record);
                  return;
                }
                const isPlan = path.startsWith("standards/plans/");
                toast.success(`${isPlan ? "巡检方案" : "巡检标准"}已保存 · V${record.version}`, {
                  description: isPlan
                    ? "仅对后续派单生效，已派任务保持原样。"
                    : "方案仍引用原版本，可在方案详情中核对更新。",
                });
                saved(record);
              },
            );
          }}
        >
          <fieldset className="min-w-0 space-y-4" disabled={busy}>
            {children}
            <div className="space-y-1.5">
              <Label htmlFor="change-reason">变更说明（必填）</Label>
              <Input
                id="change-reason"
                required
                maxLength={200}
                name="reason"
                value={reasonInput}
                onChange={(event) => setReasonInput(event.target.value)}
              />
            </div>
          </fieldset>
        </form>
        <DialogFooter className="flex-wrap">
          {duplicate && (
            <p role="alert" className="text-destructive w-full text-sm">
              本站已存在同名巡检方案，请核对已有方案或修改名称后重试。
            </p>
          )}
          {failure && (
            <div className="w-full">
              <Failure failure={failure} onRefresh={() => confirmDiscard(reload)} />
            </div>
          )}
          <Button type="button" variant="outline" disabled={busy} onClick={() => confirmDiscard(close)}>
            取消
          </Button>
          <Button type="submit" form="save-configuration" disabled={!allowed}>
            {busy ? "正在保存…" : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
