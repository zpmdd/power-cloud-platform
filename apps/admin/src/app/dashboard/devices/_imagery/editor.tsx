import { useState } from "react";

import { ArrowLeft, RefreshCw } from "lucide-react";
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
import { ApiError, errorMessage } from "@/lib/api";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice } from "../../_components/scope";
import { Capture, Judgment } from "./fields";
import { examples, type Pair, selectImage } from "./photos";
import { type Action, type Case, can, isMark, labels, type Overview, type Scope, states } from "./records";
import { type Draft, prepare, recheck, type Submission, submit } from "./submission";
import { Gallery, useOriginals } from "./viewer";

type Props = {
  row?: Case;
  data: Overview;
  scope: Scope;
  reserve?: Pair;
  close: () => void;
  update: (data: Overview, saved?: Case, pair?: Pair) => void;
};

export function Editor({ row, data, scope, reserve, close, update }: Props) {
  const images = useOriginals(scope, row);
  const [pair, keep] = useState(reserve);
  const [dirty, setDirty] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => ({
    taskId: row?.taskId ?? "",
    deviceId: row?.deviceId ?? "",
    photos: row?.status === "interpreted" && reserve ? reserve : {},
    note: "",
    finding: "",
    categoryId: "",
  }));
  const [pending, setPending] = useState<Submission | undefined>(undefined);
  const [confirm, setConfirm] = useState<Submission | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [retry, setRetry] = useState(false);
  const [blocked, block] = useState(false);
  const { busy, execute, failure } = useOperation({ readOnly: true });
  const message = error ?? failure?.message;
  const locked = busy || !!pending || !!confirm;
  const unsaved = dirty || locked || !!pair;
  useScopeChangeNotice(unsaved ? "影像尚未保存或核对，请先处理或返回清单。" : undefined, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    unsaved,
    "将清空当前输入和本页预留图片。回执未核实时，请先记下请求号并在清单中核对。",
  );
  const options: Action[] = row ? row.allowedActions : ["capture"];
  const actions = options.filter((a) => can(scope, a, row));
  const capture = actions.includes("capture") || actions.includes("recapture");
  const marking = actions.includes("interpret") || actions.includes("compare");
  const review = actions.includes("approve") || actions.includes("return");
  const mark = row?.history.filter(isMark).at(-1);
  const last = row?.history.at(-1);
  const creates = review && mark?.finding === "abnormal";
  const outdated =
    creates &&
    !data.categories.some(
      (c) => c.id === mark.categoryId && c.version === mark.categoryVersion && c.name === mark.categoryName,
    );
  const disabled = locked || (!!row && !images.urls);
  const device = data.devices.find((d) => d.id === draft.deviceId);
  function change(fields: Partial<Draft>) {
    setDirty(true);
    setError(undefined);
    setDraft((old) => ({ ...old, ...fields }));
  }
  function send(request: Submission, readOnly = false) {
    setConfirm(undefined);
    void execute(
      async (signal) => {
        setPending(request);
        setRetry(false);
        setError(undefined);
        try {
          return await (readOnly
            ? recheck(request, signal)
            : submit(request, signal, (receipt) => setPending({ ...request, receipt })));
        } catch (reason) {
          signal.throwIfAborted();
          if (reason instanceof ApiError && reason.status >= 400 && reason.status < 500 && !readOnly) {
            if (reason.status === 409) block(true);
            else setPending(undefined);
          }
          throw reason;
        }
      },
      ({ data: latest, saved }) => {
        if (saved) {
          toast.success(`已从本站历史核对「${labels[request.action]}」 · 当前 V${saved.version}`);
          update(latest, saved, pair);
        } else {
          update(latest);
          if (blocked) {
            setPending(undefined);
            block(false);
            setError("本站尚无本次请求，已重读最新资料。请核对输入及类别后再办理。");
          } else {
            setRetry(true);
            setError("本站尚未找到此请求，可用原请求号和相同内容重试。");
          }
        }
      },
    );
  }
  function start(action: Action) {
    if (disabled) return;
    try {
      const request = prepare(scope, data, row, action, draft);
      if (action === "approve") setConfirm(request);
      else send(request);
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }
  const fields = { data, draft, change, disabled };
  return (
    <section className="panel @container min-w-0 space-y-4 p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="panel-title">
          {row ? `${device?.name} · ${row.deviceId} · ${states[row.status]} V${row.version}` : "登记首批影像"}
        </h2>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => confirmDiscard(close)}>
          <ArrowLeft />
          返回并刷新清单
        </Button>
      </div>
      {last?.action === "return" && (
        <p className="rounded-md border p-3 text-amber-800 dark:text-amber-300">
          退回意见 · {last.note}。请在原复检图上重新标记并提交比对。
        </p>
      )}
      {row && (
        <fieldset className="min-w-0" disabled={locked}>
          <Gallery
            row={row}
            data={data}
            images={images}
            point={draft.point}
            change={marking ? (point) => change({ point }) : undefined}
          />
        </fieldset>
      )}
      {actions.length > 0 && (
        <div className="grid min-w-0 gap-3 border-t pt-4">
          {capture && (
            <Capture
              {...fields}
              second={!!row}
              reserve={pair}
              pick={(key, file) =>
                void execute(
                  (signal) => selectImage(file, signal),
                  (selected) => change({ photos: { ...draft.photos, [key]: selected } }),
                )
              }
              generate={() =>
                void execute(
                  async (signal) => {
                    if (row) return { chosen: await examples(true, signal) };
                    const [chosen, other] = await Promise.all([examples(false, signal), examples(true, signal)]);
                    return { chosen, other };
                  },
                  (result) => {
                    change({ photos: result.chosen });
                    keep(result.other);
                  },
                )
              }
            />
          )}
          {row && marking && <Judgment {...fields} row={row} />}
          {pair && row?.status === "pending" && (
            <p className="text-muted-foreground text-xs">
              本页已预留复检双图，初判完成后可核对。离开本页后可重新生成。
            </p>
          )}
          {!capture && (
            <label htmlFor="imagery-note" className="space-y-1 font-medium">
              {review ? "复核意见" : "判读说明"}
              <Input
                id="imagery-note"
                placeholder="请填写 1 至 300 字虚构说明"
                value={draft.note}
                disabled={disabled}
                onChange={(e) => change({ note: e.target.value })}
              />
            </label>
          )}
          {creates && (
            <p className="text-amber-800 dark:text-amber-300">
              本次比对异常，复核通过会在本站生成一张本地虚构缺陷单，计入缺陷统计。
            </p>
          )}
          {outdated && <p role="alert">缺陷类别已变化，请退回运行员重新选择。</p>}
          {message && (
            <p role="alert" className="text-destructive">
              {message}
            </p>
          )}
          {pending && !busy && (
            <div className="space-y-2 rounded-lg border p-3">
              <p>
                请先核对保存结果，勿重复填报。请求号 <code className="select-all">{pending.requestId}</code>
              </p>
              <Button size="sm" variant="outline" onClick={() => send(pending, true)}>
                <RefreshCw />
                重读核对
              </Button>
              {retry && (
                <Button size="sm" onClick={() => send(pending)}>
                  按原请求重试
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {busy && <span role="status">正在处理，请稍候…</span>}
            {actions.map((action) => (
              <Button
                key={action}
                variant={action === "return" ? "outline" : "default"}
                disabled={disabled || (action === "approve" && outdated)}
                onClick={() => start(action)}
              >
                {labels[action]}
              </Button>
            ))}
          </div>
        </div>
      )}
      {!actions.length && row?.status !== "approved" && (
        <p className="text-muted-foreground">
          当前身份仅可查阅。{row?.status === "submitted" ? "请由独立审核员复核。" : "请由运行员继续办理。"}
        </p>
      )}
      {confirm && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirm(undefined);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>确认复核通过？</DialogTitle>
              <DialogDescription className="[overflow-wrap:anywhere]">
                {device?.name} · {row?.deviceId} · V{row?.version}。
                {creates
                  ? "复检异常，确认后将在本站生成一张本地虚构缺陷单，并计入缺陷统计。"
                  : "复检正常，确认后结束本单，不生成缺陷单。"}
                复核意见为“{draft.note.trim()}”。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(undefined)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => send(confirm)}>
                {creates ? "确认异常并建单" : "确认正常并结束"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {discardDialog}
    </section>
  );
}
