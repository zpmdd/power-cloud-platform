import { useState } from "react";

import { ChevronDown, ChevronUp, X } from "lucide-react";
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
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, errorMessage } from "@/lib/api";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { historyPath } from "./actions";
import { Choice } from "./editor";
import { inCatalog } from "./order";
import { OrderList } from "./order-list";
import {
  bindingVersion,
  type Change,
  checkChange,
  draftFor,
  moveDevice,
  type PlanDraft,
  prepareChange,
  type Request,
  saveChange,
} from "./plan-changes";
import type { Planning } from "./planning";
import type { Item, Overview } from "./records";

function DeviceOrder({ ids, list, change }: { ids: string[]; list: Planning; change: (ids: string[]) => void }) {
  return (
    <div className="space-y-2">
      <p>本站设备次序 · 已选 {ids.length} / 99</p>
      <p className="text-muted-foreground text-xs">按点击顺序加入。可用上下箭头调整，保存时采用当前设备档案。</p>
      <div className="flex max-h-32 flex-wrap gap-1 overflow-auto">
        {list.devices.map((device) => (
          <Button
            type="button"
            key={device.id}
            className="h-auto max-w-full [overflow-wrap:anywhere] whitespace-normal"
            variant="outline"
            size="xs"
            disabled={ids.includes(device.id) || ids.length >= 99}
            onClick={() => change([...ids, device.id])}
          >
            {device.id} · {device.name}
          </Button>
        ))}
        {!list.devices.length && <p>本站暂无可选设备</p>}
      </div>
      <ol className="max-h-52 divide-y overflow-auto rounded-md border empty:hidden">
        {ids.map((id, index) => {
          const device = list.devices.find((d) => d.id === id);
          return (
            <li key={id} className="flex flex-wrap items-center justify-between gap-1 p-2 text-xs">
              <span>
                {index + 1}. {id} ·{" "}
                {device ? `${device.name} · ${device.type} · ${device.model}` : "已不在目录，请移除"}
              </span>
              <div className="flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`上移 ${id}`}
                  disabled={index === 0}
                  onClick={() => change(moveDevice(ids, index, -1))}
                >
                  <ChevronUp />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`下移 ${id}`}
                  disabled={index === ids.length - 1}
                  onClick={() => change(moveDevice(ids, index, 1))}
                >
                  <ChevronDown />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`移除 ${id}`}
                  onClick={() => change(ids.filter((value) => value !== id))}
                >
                  <X />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function PlanEditor({
  data,
  list,
  change,
  close,
}: {
  data: Overview;
  list: Planning;
  change: Change;
  close: (reload: boolean) => void;
}) {
  const { role, station, actorId } = useStation();
  const { busy, execute } = useOperation();
  const [initial] = useState(() => draftFor(change, list.date));
  const [draft, setDraft] = useState(initial);
  const [issue, setIssue] = useState<{ message: string; request?: Request } | undefined>(undefined);
  const blocked = issue?.request;
  const frozen = !!blocked || busy;
  const { row, kind } = change;
  const disable = change.kind === "plan" && change.disable;
  const title = disable ? "停用计划" : (row ? "改版" : "登记") + (kind === "template" ? "模板" : "计划");
  const dirty = draft !== initial || !!blocked;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    blocked ? "关闭将丢失待核对输入，不会撤回服务已收到的内容。" : "关闭将清除本次航巡输入。",
  );
  useScopeChangeNotice(dirty || busy ? "请先完成或取消当前航巡编辑。" : undefined, { navigation: true });
  const template = list.templates.find((t) => t.id === draft.templateId);
  const drone = data.drones.find((d) => d.id === draft.droneId);
  const path = !disable && drone?.action === "telemetry" ? historyPath(drone) : null;
  const history = useResource<Item[]>(role, path);
  const binding = drone && bindingVersion(data, drone.id, history.data);
  const once = draft.schedule === "once";
  function patch(fields: Partial<PlanDraft>) {
    if (frozen) return;
    setIssue(undefined);
    setDraft((previous) => ({ ...previous, ...fields }));
  }
  function cancel() {
    if (!busy) confirmDiscard(() => close(!!blocked));
  }
  function run(request: Request, checking: boolean) {
    void execute(
      async (signal) => {
        try {
          if (checking) {
            const { current, confirmed } = await checkChange(request, signal);
            if (!current || !confirmed)
              return {
                request,
                message: current
                  ? `清单中 ${current.code} 已为 V${current.version}，未核实本次内容。请返回清单核对后处理。`
                  : "尚未查到该编码，请返回清单核对。",
              };
            return current;
          }
          return await saveChange(request, signal);
        } catch (error) {
          const status = error instanceof ApiError ? error.status : 0;
          return {
            request: checking || status === 409 || !status || status >= 500 ? request : undefined,
            message: errorMessage(error),
          };
        }
      },
      (result) => {
        if ("message" in result) return setIssue(result);
        toast.success(`${result.code} · 已核对 V${request.version}`, {
          description: `当前版本 V${result.version}，已重新读取。`,
        });
        close(true);
      },
    );
  }
  function submit() {
    if (frozen) return;
    try {
      const request = prepareChange({ role, stationId: station.id, actorId }, data, list, change, draft, history.data);
      setIssue(undefined);
      run(request, false);
    } catch (e) {
      setIssue({ message: errorMessage(e) });
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere] sm:max-w-xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {station.name} · 本机虚构演练{row && ` · ${row.code} V${row.version}`}
            。仅手工登记，不自动执行，不影响已登记任务。
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {disable && row ? (
            <p>确认停用「{row.name}」？保留原模板、设备次序和关联，停用后不再允许登记新任务。</p>
          ) : (
            <fieldset disabled={frozen} className="grid min-w-0 gap-3 text-sm">
              {!row && (
                <label htmlFor="plan-code">
                  编码
                  <Input
                    id="plan-code"
                    placeholder="1–32 位字母、数字、短横线或下划线"
                    value={draft.code}
                    onChange={(e) => patch({ code: e.target.value })}
                  />
                </label>
              )}
              <label htmlFor="plan-name">
                虚构名称
                <Input
                  id="plan-name"
                  placeholder="1–60 个字符"
                  value={draft.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              {kind === "template" ? (
                <DeviceOrder list={list} ids={draft.deviceIds} change={(deviceIds) => patch({ deviceIds })} />
              ) : (
                <>
                  <Choice
                    label="设备次序模板"
                    options={list.templates.map((t) => [t.id, `${t.code} · ${t.name} V${t.version}`])}
                    disabled={frozen}
                    value={draft.templateId}
                    change={(templateId) => patch({ templateId })}
                  />
                  {template && (
                    <>
                      <OrderList devices={template.devices} />
                      {!inCatalog(template, list.devices) && <p role="alert">设备档案发生变化，请先改版模板。</p>}
                    </>
                  )}
                  <Choice
                    label="无人机"
                    value={draft.droneId}
                    options={data.drones.map((d) => [d.id, `${d.code} · ${d.name}`])}
                    disabled={frozen}
                    change={(droneId) => patch({ droneId })}
                  />
                  {drone && (
                    <p>
                      当前机巢 · {data.nests.find((n) => n.id === drone.nestId)?.code}
                      {binding && ` · 关联版本 V${binding}`}
                    </p>
                  )}
                  {path && !binding && (
                    <Pending
                      error={
                        history.error ??
                        (history.data !== undefined ? "关联版本与本站记录不符，请重新读取。" : undefined)
                      }
                      reload={history.reload}
                    />
                  )}
                  {row && (
                    <p className="text-muted-foreground text-xs">
                      保存时将以上述模板及当前机巢关联启用新版。原计划使用 {row.templateName} V{row.templateVersion}
                      ，关联版本 V{row.bindingVersion}。
                    </p>
                  )}
                  <Choice
                    label="计划类型"
                    options={[
                      ["once", "单次"],
                      ["interval", "周期"],
                    ]}
                    disabled={frozen}
                    value={draft.schedule}
                    change={(v) => patch({ schedule: v === "interval" ? "interval" : "once" })}
                  />
                  <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                    <label htmlFor="plan-start" className="min-w-0">
                      {once ? "演练日期" : "开始日期"}
                      <Input
                        id="plan-start"
                        type="date"
                        value={draft.startDate}
                        onChange={(e) => patch({ startDate: e.target.value })}
                      />
                    </label>
                    {!once && (
                      <label htmlFor="plan-end" className="min-w-0">
                        结束日期（含）
                        <Input
                          id="plan-end"
                          type="date"
                          value={draft.endDate}
                          onChange={(e) => patch({ endDate: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                  {!once && (
                    <label htmlFor="plan-step">
                      从开始日期起，每隔天数（1–365）
                      <Input
                        id="plan-step"
                        inputMode="numeric"
                        value={draft.intervalDays}
                        onChange={(e) => patch({ intervalDays: e.target.value })}
                      />
                    </label>
                  )}
                </>
              )}
            </fieldset>
          )}
          {issue && (
            <p className="text-destructive text-sm" role="alert">
              {issue.message}
              {blocked && " 请只读核对或返回清单刷新，避免重复提交。"}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
              {blocked ? "返回清单" : "取消"}
            </Button>
            {blocked ? (
              <Button type="button" disabled={busy} onClick={() => run(blocked, true)}>
                刷新核对
              </Button>
            ) : (
              <Button type="submit" disabled={busy || !!(path && !binding)}>
                {busy ? "正在核对…" : `确认${title}`}
              </Button>
            )}
          </DialogFooter>
        </form>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
