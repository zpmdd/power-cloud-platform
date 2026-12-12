import { useLayoutEffect, useState } from "react";

import { ArrowRight, History } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import type { Binding, BindingEntry, Detail, ModelClass } from "./assets";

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
  const { execute, busy, failure } = useOperation();
  const path = stationPath(station.id, `assets/${encodeURIComponent(device.id)}/binding`);
  const history = useResource<BindingEntry[]>(role, `${path}/history`);
  const name = (id: string) => classes.find((item) => item.id === id)?.name ?? id;
  const options = classes.filter((item) => item.type === device.type && item.id !== binding.modelClassId);
  const editable = role === "operator" && device.stationId === station.id;
  const disabled = busy || Boolean(failure?.conflict);
  const next = options.find((item) => item.id === target);
  const invalid = !editable || disabled || !next || !reason.trim() || reason.length > 1000;
  const wrongDevice = history.data?.some((row) => row.deviceId !== device.id);
  const dirty = Boolean(target || reason);
  useScopeChangeNotice(dirty || busy ? "请先完成分类绑定或撤销更改，再离开当前页面。" : undefined, {
    navigation: true,
  });

  useLayoutEffect(() => {
    if (!dirty && !busy) return;
    setBlocked(true);
    return () => setBlocked(false);
  }, [dirty, busy, setBlocked]);

  function save() {
    if (invalid || !next) return;
    void execute(
      async (signal) => {
        const updated = await jsonRequest<Detail>(role, path, signal, {
          method: "PUT",
          body: { modelClassId: next.id, version: binding.version, reason: reason.trim() },
        });
        if (
          updated.stationId !== station.id ||
          updated.id !== device.id ||
          updated.binding?.modelClassId !== next.id ||
          updated.binding.version !== binding.version + 1
        ) {
          throw new ApiError("分类变更结果与所选设备或版本不匹配，请刷新核对。", 409);
        }
        return updated;
      },
      (updated) => {
        toast.success(`${device.name} 已绑定至${next.name}`);
        saved(updated);
      },
    );
  }

  return (
    <>
      <div className="bg-muted/50 space-y-1 rounded-lg p-3">
        <h3 className="font-medium">
          {device.name} · {device.type}
        </h3>
        <p>
          当前分类　{name(binding.modelClassId)} · V{binding.version}
        </p>
        {device.locked && <p className="text-muted-foreground text-xs">位置已锁定，变更分类不影响位置和锁定状态。</p>}
      </div>
      {!editable && <p className="text-muted-foreground">当前角色只读，运行员可变更模型分类。</p>}
      {editable && !options.length && <p role="status">暂无其他同类型分类可选。</p>}
      {editable && options.length > 0 && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="asset-target">目标分类</Label>
            <Select value={target} onValueChange={setTarget} disabled={disabled}>
              <SelectTrigger id="asset-target" className="w-full">
                <SelectValue placeholder={`选择其他${device.type}分类`} />
              </SelectTrigger>
              <SelectContent position="popper">
                {options.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="asset-reason">变更原因</Label>
            <Textarea
              id="asset-reason"
              required
              disabled={disabled}
              value={reason}
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
              placeholder="请填写变更依据，最多 1000 字"
            />
          </div>
          <Failure failure={failure} onRefresh={dirty ? undefined : reload} />
          {dirty && !busy && (
            <p role="status" className="text-muted-foreground text-xs">
              分类绑定尚未保存，请先确认绑定或撤销更改，再关闭弹窗或切换站点。
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {next && (
              <span className="text-muted-foreground mr-auto text-xs">
                {name(binding.modelClassId)} → {next.name}
              </span>
            )}
            {dirty && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setTarget("");
                  setReason("");
                }}
              >
                撤销更改
              </Button>
            )}
            <Button type="submit" disabled={invalid}>
              {busy ? "正在保存…" : "确认绑定"}
            </Button>
          </div>
        </form>
      )}
      <section className="min-w-0 space-y-3 border-t pt-3">
        <h3 className="panel-title flex items-center gap-2">
          <History className="size-4" />
          绑定历史
        </h3>
        {!history.data && <Pending {...history} />}
        {wrongDevice && <Pending error="绑定历史与当前设备不匹配" reload={history.reload} />}
        {history.data?.length === 0 && (
          <p role="status" className="text-muted-foreground">
            暂无绑定变更记录
          </p>
        )}
        {history.data && !wrongDevice && (
          <ol className="divide-y">
            {history.data.map((row) => (
              <li key={row.version} className="space-y-1 py-3 first:pt-0">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  {name(row.beforeModelClassId)}
                  <ArrowRight className="text-muted-foreground size-4" />
                  {name(row.modelClassId)}
                </p>
                <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{row.reason}</p>
                <p className="text-muted-foreground text-xs">
                  V{row.version} · {roles[row.role].name} · {timestamp(row.at)}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
