import { useState } from "react";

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
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { statusNames } from "./profile";
import {
  confirmedTrial,
  createdTrial,
  type TrialProfile,
  type TrialRequest,
  trialFields,
  trialRequest,
} from "./trial-station";

export function CreateTrial({
  catalog,
  trigger,
  close,
}: {
  catalog: TrialProfile[];
  trigger: HTMLButtonElement;
  close: () => void;
}) {
  const { role, reload } = useStation();
  const [draft, setDraft] = useState({ name: "", capacity: "", projectMode: "" });
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState<TrialRequest>();
  const { busy, failure, execute } = useOperation();
  const fields = trialFields(draft, catalog);
  const locked = busy || Boolean(pending) || failure?.conflict;
  const dirty = Boolean(draft.name || draft.capacity || draft.projectMode);
  const notice = pending ? "建站结果尚未确认，请先用原请求核对。" : "请先完成或放弃建站。";
  useScopeChangeNotice(dirty ? notice : undefined, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    pending
      ? "测试站可能已创建。放弃将清除原请求号并刷新站点清单，请先到一站试验台核对，避免重复建站。"
      : "继续操作会清除本次填写的虚构测试站资料。",
  );
  function requestClose() {
    if (!busy) confirmDiscard(pending || failure?.conflict ? reload : close);
  }

  function submit() {
    setAttempted(true);
    if (typeof fields === "string" || busy || failure?.conflict) return;
    void execute(
      async (signal) => {
        const body = trialRequest(fields, pending);
        const path = stationPath("S1", "sites/trials");
        let received = false;
        try {
          const result = await jsonRequest<unknown>(role, path, signal, { method: "POST", body });
          received = true;
          if (createdTrial(result, body, catalog, Boolean(pending))) {
            const current = confirmedTrial(result, await jsonRequest<unknown>(role, path, signal));
            if (current) return current;
          }
          throw new ApiError("建站回执与本次提交或试验台清单不符，无法确认结果。", 0);
        } catch (error) {
          const rejected =
            error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408;
          if (!signal.aborted && (received || !rejected)) setPending(body);
          throw error;
        }
      },
      (site) => {
        toast.success(`${site.name} · ${site.stationId} · 已${statusNames[site.status]} · V${site.version}`);
        reload();
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg"
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader className="pr-6">
          <DialogTitle>新建虚构测试站</DialogTitle>
          <DialogDescription>新站对三个演示角色可见，含示例设备，不复制历史数据。</DialogDescription>
        </DialogHeader>
        <form
          id="trial-create"
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <fieldset disabled={locked} className="min-w-0 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="trial-name">测试站名称（1 至 36 字）</Label>
              <div className="flex items-center gap-1 text-sm">
                <span className="shrink-0">测试站·</span>
                <Input
                  id="trial-name"
                  aria-description="系统自动添加前缀“测试站·”和后缀“（虚构）”"
                  value={draft.name}
                  required
                  placeholder="例如 星河"
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
                <span className="shrink-0">（虚构）</span>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="trial-capacity">装机容量 (MW)</Label>
              <Input
                id="trial-capacity"
                value={draft.capacity}
                required
                inputMode="decimal"
                placeholder="0.001 至 10000，最多三位小数"
                onChange={(event) => setDraft({ ...draft, capacity: event.target.value })}
              />
            </div>
            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-2 text-sm font-medium">项目部归属</legend>
              {[
                ["shared", "与一站共用示例一部"],
                ["own", "新建独立测试项目部"],
              ].map(([value, title]) => (
                <Label key={value} className="flex items-center gap-2 rounded-lg border p-3 leading-relaxed">
                  <input
                    type="radio"
                    name="trial-project"
                    required
                    value={value}
                    checked={draft.projectMode === value}
                    onChange={() => setDraft({ ...draft, projectMode: value })}
                  />
                  {title}
                </Label>
              ))}
            </fieldset>
          </fieldset>
          {attempted && typeof fields === "string" && (
            <p className="text-destructive" role="alert">
              {fields}
            </p>
          )}
          <p className="font-medium">创建后，站名、装机容量和项目部均为只读。</p>
          <Failure failure={failure} onRefresh={requestClose} />
          {pending && (
            <p className="text-muted-foreground leading-relaxed [overflow-wrap:anywhere]" role="status">
              建站结果尚未确认。{failure?.conflict ? "请重新加载并核对试验台。" : "请用原请求重试，避免重复建站。"}
              请求号 {pending.requestId}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={requestClose}>
            关闭
          </Button>
          <Button type="submit" form="trial-create" disabled={busy || failure?.conflict}>
            {busy && "正在核对…"}
            {!busy && (pending ? "用原请求重试" : "确认创建")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
