import { useId, useLayoutEffect, useRef, useState } from "react";

import { ArrowRight, History } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import type { Binding, BindingEntry, Detail, ModelClass } from "./assets";
import { bindingChange, bindingClass, bindingReceipt, validBindingHistory } from "./class-binding";
import { classLabels, validCatalog } from "./class-catalog";
import { ClassPicker } from "./class-picker";

export function focusBindingTarget(scope: HTMLElement | null) {
  resumeTaskFocus(scope?.querySelector<HTMLButtonElement>("button#asset-target") ?? null);
}

export function BindingPreview({
  current,
  next,
  reason,
  review,
}: {
  current: ModelClass;
  next: { id: string; name?: string };
  reason: string;
  review: boolean;
}) {
  const id = useId();
  return (
    <section className="min-w-0 space-y-3 wrap-anywhere">
      <h3 ref={resumeTaskFocus} tabIndex={-1} aria-describedby={`${id}-classes ${id}-effect`} className="panel-title">
        {review ? "本次提交" : "核对绑定"}
      </h3>
      <dl id={`${id}-classes`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2">
        <dt className="text-muted-foreground">{review ? "提交前分类" : "原分类"}</dt>
        <dd className="grid gap-x-3 whitespace-pre-wrap sm:grid-cols-2">
          <span>{current.name}</span>
          <span>编号　{current.id}</span>
        </dd>
        <dt className="text-muted-foreground">目标分类</dt>
        <dd className="grid gap-x-3 whitespace-pre-wrap sm:grid-cols-2">
          <span className="font-medium">{next.name ?? "当前目录未提供名称"}</span>
          <span>编号　{next.id}</span>
        </dd>
      </dl>
      <div className="space-y-1">
        <h4 className="font-medium">变更原因</h4>
        <p className="whitespace-pre-wrap">{reason}</p>
      </div>
      <p id={`${id}-effect`}>仅调整本台设备的分类归属和对应统计，型号、位置和锁定状态不变。</p>
    </section>
  );
}

export function BindingPanel({
  device,
  binding,
  classes,
  saved,
  reload,
  setBlocked,
}: {
  device: Detail;
  binding: Binding;
  classes: ModelClass[];
  saved: (next: Detail) => void;
  reload: () => void;
  setBlocked: (blocked: boolean) => void;
}) {
  const { station, role } = useStation();
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState(false);
  const undoForm = useRef<HTMLFormElement>(null);
  const { execute, busy, failure } = useOperation();
  const review = Boolean(failure?.conflict);
  const devicePath = stationPath(station.id, `assets/${encodeURIComponent(device.id)}`);
  const path = `${devicePath}/binding`;
  const history = useResource<BindingEntry[]>(role, `${path}/history`, review ? "review" : undefined);
  const fresh = useResource<Detail | null>(role, review ? devicePath : null);
  const directory = useResource<ModelClass[]>(role, review ? stationPath(station.id, "assets/model-classes") : null);
  const current = bindingClass(classes, device);
  const display = classLabels(classes);
  const options = classes.filter((item) => item.type === device.type && item.id !== binding.modelClassId);
  const editable = role === "operator" && device.stationId === station.id && !!current;
  const disabled = busy || review;
  const next = options.find((item) => item.id === target);
  const body = bindingChange(classes, device, target, reason);
  const showForm = editable && options.length > 0;
  const showPreview = showForm && preview;
  const latest = review ? fresh.data : device;
  const rows = review ? directory.data : classes;
  const error = fresh.error ?? directory.error ?? history.error;
  const entries = history.data;
  const waiting = latest === undefined || rows === undefined || entries === undefined;
  const checked =
    !waiting &&
    latest?.stationId === station.id &&
    latest.id === device.id &&
    latest.type === device.type &&
    (latest.status === "warning" || latest.status === "normal") &&
    (!review ||
      validCatalog(
        rows,
        station.id,
        classes.filter((row) => !row.parentId),
      )) &&
    validBindingHistory(entries, latest, rows);
  const invalid = !editable || disabled || !next || !body || !checked;
  const dirty = Boolean(target || reason);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    "将清除绑定目标和变更原因并重新读取设备与目录，已保存的变更不会撤销。",
  );
  useScopeChangeNotice(dirty || busy ? "请先完成分类绑定或撤销更改，再离开当前页面。" : undefined, {
    navigation: true,
  });

  useLayoutEffect(() => {
    if (!dirty && !busy) {
      focusBindingTarget(undoForm.current);
      undoForm.current = null;
      return;
    }
    setBlocked(true);
    return () => setBlocked(false);
  }, [dirty, busy, setBlocked]);

  function save() {
    if (invalid || !next || !body || !preview) return;
    void execute(
      async (signal) => {
        try {
          const updated = await jsonRequest<Detail>(role, path, signal, { method: "PUT", body });
          if (bindingReceipt(updated, device, body)) return updated;
        } catch (error) {
          if (
            signal.aborted ||
            (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
          )
            throw error;
        }
        throw new ApiError("分类归属变更结果未确认，请核对最新设备与绑定历史，避免重复提交。", 409);
      },
      (updated) => {
        toast.success(`${device.name} 已绑定至${display(next)}`);
        saved(updated);
      },
    );
  }

  return (
    <>
      <div className="bg-muted/50 space-y-1 rounded-lg p-3 [overflow-wrap:anywhere]">
        <h3 className="font-medium">
          {device.name} · {device.type}
        </h3>
        <p>
          {!showPreview &&
            `${review ? "提交前分类" : "当前分类"}　${current ? display(current) : binding.modelClassId} · `}
          绑定 V{binding.version}
          {current?.catalogVersion !== undefined && ` · 目录 V${current.catalogVersion}`}
          {showPreview && typeof device.locked === "boolean" && (device.locked ? " · 位置已锁定" : " · 位置未锁定")}
        </p>
        {device.locked && !showPreview && (
          <p className="text-muted-foreground text-(length:--work-note)">位置已锁定，变更分类不影响锁定状态。</p>
        )}
      </div>
      {!current && (
        <p role="alert" className="text-destructive">
          原绑定与本站设备类型或目录不符，请重读。
        </p>
      )}
      {role !== "operator" && <p className="text-muted-foreground">当前角色只读，仅运行员可变更分类。</p>}
      {editable && !options.length && <p role="status">暂无其他同类型分类可选。</p>}
      {showForm && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!invalid) setPreview(true);
          }}
        >
          {preview ? (
            <BindingPreview
              current={current}
              next={next ?? { id: target }}
              reason={body?.reason ?? reason}
              review={review}
            />
          ) : (
            <>
              <div ref={focusBindingTarget} className="space-y-1.5">
                <Label htmlFor="asset-target">目标分类</Label>
                <ClassPicker
                  id="asset-target"
                  label="目标分类"
                  catalog={classes}
                  options={options}
                  value={target}
                  change={setTarget}
                  disabled={disabled}
                  placeholder={`选择其他${device.type}分类`}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="asset-reason">变更原因</Label>
                <Textarea
                  id="asset-reason"
                  required
                  readOnly={disabled}
                  value={reason}
                  maxLength={1000}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="必填，最多 1000 字"
                />
              </div>
            </>
          )}
          {preview && <Failure failure={failure} />}
          {dirty && !busy && !preview && (
            <p role="status" className="text-muted-foreground text-(length:--work-note)">
              保存或撤销更改后可关闭或切站。
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {dirty && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={(event) => {
                  if (review) {
                    confirmDiscard(reload);
                    return;
                  }
                  // 核对页撤销时选择框会重新挂载，编辑页撤销时原框仍在。
                  if (!preview) undoForm.current = event.currentTarget.form;
                  setTarget("");
                  setReason("");
                  setPreview(false);
                }}
              >
                {review ? "放弃输入并重读" : "撤销更改"}
              </Button>
            )}
            {!review &&
              (preview ? (
                <>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setPreview(false)}>
                    返回修改
                  </Button>
                  <Button type="button" disabled={invalid} onClick={save}>
                    {busy ? "正在保存…" : "确认绑定"}
                  </Button>
                </>
              ) : (
                <Button type="submit" disabled={invalid}>
                  核对绑定
                </Button>
              ))}
          </div>
        </form>
      )}
      <section className="min-w-0 space-y-3 border-t pt-3">
        <h3 className="panel-title flex items-center gap-2">
          <History className="size-4" />
          绑定历史
        </h3>
        {(!checked || error) && (
          <Pending
            error={error ?? (waiting ? undefined : "设备归属、目录或绑定历史不一致，请重读核对。")}
            reload={() => {
              if (!review) {
                confirmDiscard(reload);
                return;
              }
              fresh.reload();
              directory.reload();
              history.reload();
            }}
          />
        )}
        {review && checked && (
          <div className="flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
            <div className="min-w-0 space-y-1">
              <p>
                只读核对 · 最新分类　{bindingClass(rows, latest)?.name} · 绑定 V{latest.binding?.version}
              </p>
              <p className="text-xs">分类编号　{latest.binding?.modelClassId}</p>
              <p className="text-xs">
                间隔编码　{latest.bayCode ?? "未提供"} · 运行状态　
                {latest.status === "warning" ? "告警" : "正常"}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                fresh.reload();
                directory.reload();
                history.reload();
              }}
            >
              重读归属
            </Button>
          </div>
        )}
        {checked && history.data?.length === 0 && (
          <p role="status" className="text-muted-foreground">
            暂无绑定变更记录
          </p>
        )}
        {checked && !!history.data?.length && (
          <>
            <p className="text-muted-foreground text-(length:--work-note)">
              历史归属以分类编号为准。括号中为当前名称，曾用名见分组历史。
            </p>
            <ol className="divide-y">
              {history.data.map((row) => (
                <li key={row.version} className="space-y-1 py-3 [overflow-wrap:anywhere] first:pt-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span>
                      {row.beforeModelClassId}（{bindingClass(rows, latest, row.beforeModelClassId)?.name}）
                    </span>
                    <ArrowRight className="text-muted-foreground size-4" />
                    <span>
                      {row.modelClassId}（{bindingClass(rows, latest, row.modelClassId)?.name}）
                    </span>
                  </p>
                  <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{row.reason}</p>
                  <p className="text-muted-foreground text-(length:--work-note)">
                    V{row.version} · {roles[row.role].name} · {timestamp(row.at)}
                  </p>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
      {discardDialog}
    </>
  );
}
