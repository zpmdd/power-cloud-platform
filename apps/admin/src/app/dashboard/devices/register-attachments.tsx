import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Download, RefreshCw } from "lucide-react";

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
import {
  ApiError,
  checkExpiry,
  errorMessage,
  fetchFile,
  identityState,
  jsonRequest,
  localIdentity,
  stationPath,
} from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { focusDirectoryTitle } from "../organization/directory-actions";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import {
  type Attachment,
  checkedManifest,
  checkedReceipt,
  findSaved,
  type Manifest,
  prepareFile,
  type Selection,
  uploadBody,
  verifiedDownload,
} from "./register-attachments-file";
import type { RegisterRow } from "./registration";

type Step = "加载清单" | "读取文件" | "追加并核对" | "刷新核对" | "校验原件";

// 对话框一次只处理一份文件。取消、退出或卸载后，迟到结果不能更新界面或触发下载。
function useAttachmentOperation() {
  const { role, station } = useStation();
  const [account] = useState(() => identityState.getState().account);
  const guard = useCallback(
    (signal: AbortSignal) => {
      signal.throwIfAborted();
      checkExpiry();
      if (
        account !== identityState.getState().account ||
        (localIdentity && (account?.role !== role || !account.stations.includes(station.id)))
      ) {
        throw new ApiError("登录或站点已变更，请重新打开补充资料。", 403);
      }
    },
    [account, role, station.id],
  );
  const active = useRef<AbortController | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );

  const run = useCallback(
    async <T,>(next: Step, work: (signal: AbortSignal) => Promise<T>, done: (value: T) => string) => {
      if (active.current) return;
      const controller = new AbortController();
      active.current = controller;
      setStep(next);
      setNotice("");
      setError("");
      try {
        guard(controller.signal);
        const result = await work(controller.signal);
        guard(controller.signal);
        setNotice(done(result));
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      } finally {
        if (active.current === controller) {
          active.current = null;
          setStep(null);
        }
      }
    },
    [guard],
  );

  return {
    guard,
    step,
    run,
    error,
    notice,
    clear: () => {
      setNotice("");
      setError("");
    },
  };
}

function startDownload({ blob, name }: { blob: Blob; name: string }) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return `原件已核对，已发起下载「${name}」。`;
}

function AttachmentList({
  items,
  busy,
  download,
}: {
  items: Attachment[];
  busy: boolean;
  download: (item: Attachment) => void;
}) {
  if (!items.length) return <Empty>该设备暂无补充资料</Empty>;
  return (
    <ol className="divide-y" aria-label="补充资料清单">
      {items.map((item) => (
        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1 basis-60 space-y-1">
            <p className="font-medium whitespace-pre-wrap">
              第 {item.version} 份 · <bdi>{item.name}</bdi>
            </p>
            <p className="text-sm">
              文件号 <span className="font-mono">{item.id}</span>
            </p>
            <p className="text-muted-foreground text-sm">
              台账 V{item.registerVersion} · {timestamp(item.uploadedAt)} · {item.mime} · {item.size} 字节
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => download(item)}
            aria-label={`下载第 ${item.version} 份原件，文件号 ${item.id}`}
          >
            <Download />
            下载原件
          </Button>
        </li>
      ))}
    </ol>
  );
}

export function resumeAttachmentFocus(request: RefObject<boolean>, waiting: boolean, target: HTMLElement | null) {
  if (!request.current || waiting) return;
  request.current = false;
  resumeTaskFocus(target);
}

export function RegisterAttachments({
  row,
  close,
  reload,
}: {
  row: RegisterRow;
  close: () => void;
  reload: () => void;
}) {
  const { role, station } = useStation();
  const stationId = station.id;
  const { id: deviceId, version: registerVersion } = row;
  const path = stationPath(stationId, `assets/register/${encodeURIComponent(deviceId)}/attachments`);
  const [list, setList] = useState<Manifest>();
  const [file, setFile] = useState<Selection>();
  const fileInput = useRef<HTMLInputElement>(null);
  const cancelSelection = useRef<HTMLButtonElement>(null);
  const returnToSelection = useRef(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  const { guard, step, run, error, notice, clear } = useAttachmentOperation();
  const busy = !!step;
  const protecting = !!file || step === "读取文件";
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!file,
    needsCheck
      ? `将放弃设备 ${deviceId} 的本次文件选择。清单尚未核实，请核对后再追加，避免重复。`
      : `将放弃设备 ${deviceId} 的本次文件选择。已保存的资料仍会保留。`,
  );
  useScopeChangeNotice(protecting ? "请先完成补充资料核对或取消本次选择。" : undefined, { navigation: true });

  // 放弃选择会替换取消按钮。等确认窗卸载后再接回焦点，关闭整窗时仍由原入口接回。
  useEffect(() => {
    resumeAttachmentFocus(
      returnToSelection,
      busy || !!discardDialog,
      file ? cancelSelection.current : fileInput.current,
    );
  }, [busy, discardDialog, file]);

  const read = useCallback(
    async (signal: AbortSignal, previous?: Manifest) => {
      try {
        const current = await jsonRequest<Manifest>(role, path, signal);
        return checkedManifest(current, { stationId, deviceId, registerVersion }, previous);
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) {
          throw new ApiError("当前服务或设备暂不支持补充资料，仍可使用台账和原附件。", 404);
        }
        throw cause;
      }
    },
    [role, path, stationId, deviceId, registerVersion],
  );

  useEffect(() => {
    void run("加载清单", read, (current) => {
      setList(current);
      return "";
    });
  }, [run, read]);

  const ready = !busy && !!list && !needsCheck;
  const changed = list && list.registerVersion !== registerVersion;
  const moved = file && list && file.version !== list.version;
  const writable = ready && role === "operator" && row.stationId === stationId && !changed && !moved;

  function resetSelection() {
    setFile(undefined);
    clear();
  }

  async function original(item: Attachment, signal: AbortSignal) {
    guard(signal);
    const blob = await fetchFile(role, `${path}/${item.id}`, signal);
    return { blob, name: await verifiedDownload(blob, item, signal) };
  }

  // 保存后比对回执。手动核对独立按请求号和实际字节查回，避免错误回执一直阻塞核对。
  async function reconcile(signal: AbortSignal, receipt?: Attachment) {
    guard(signal);
    const current = await read(signal, list);
    const saved = file && findSaved(current, file, receipt);
    if (saved) await original(saved, signal);
    return { current, saved };
  }

  function accept({ current, saved }: Awaited<ReturnType<typeof reconcile>>) {
    setList(current);
    setNeedsCheck(false);
    if (saved) {
      resetSelection();
      return `第 ${saved.version} 份资料已保存并核对，文件号 ${saved.id}。`;
    }
    if (file) return "已刷新清单，未查到本次请求。";
    return `已刷新，共 ${current.version} 份资料。`;
  }

  function refresh() {
    if (busy) return;
    setNeedsCheck(true);
    void run("刷新核对", reconcile, accept);
  }

  function choose(selected: File | undefined) {
    if (!selected || file || !writable || !list) return;
    void run(
      "读取文件",
      (signal) => prepareFile(selected, list, signal),
      (prepared) => {
        returnToSelection.current = true;
        setFile(prepared);
        return "";
      },
    );
  }

  function save() {
    if (
      !file ||
      !list ||
      !writable ||
      file.registerVersion !== registerVersion ||
      file.stationId !== stationId ||
      file.deviceId !== deviceId
    )
      return;
    setNeedsCheck(true);
    void run(
      "追加并核对",
      async (signal) => {
        const result = await jsonRequest<Attachment>(role, path, signal, { method: "POST", body: uploadBody(file) });
        guard(signal);
        return reconcile(signal, checkedReceipt(result, file));
      },
      accept,
    );
  }

  function download(item: Attachment) {
    if (!ready || item.deviceId !== deviceId || item.stationId !== stationId) return;
    void run("校验原件", (signal) => original(item, signal), startDownload);
  }

  const locked = busy && protecting;
  function dismiss() {
    if (!locked) confirmDiscard(close);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto wrap-anywhere sm:max-w-2xl"
        onOpenAutoFocus={focusDirectoryTitle}
        showCloseButton={!locked}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>补充资料</DialogTitle>
          <DialogDescription>
            {station.name} · {deviceId} · 台账 V{registerVersion}
            {role !== "operator" && " · 只读，可下载原件"}
          </DialogDescription>
        </DialogHeader>
        {role === "operator" && (file || (list && !needsCheck && !changed)) && (
          <div className="min-w-0 space-y-3 rounded-lg border p-3">
            <p id="register-file-scope" className="font-medium">
              仅限虚构文件，禁止上传现场资料。每次一份，同名分别保留。
            </p>
            {file ? (
              <>
                <p className="font-medium whitespace-pre-wrap">
                  已选 <bdi>{file.name}</bdi>
                </p>
                <p className="text-muted-foreground text-sm">
                  {file.size} 字节 · 台账 V{file.registerVersion} · 选择时已有 {file.version} 份
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    aria-describedby="register-file-scope"
                    disabled={!writable}
                    size="sm"
                    onClick={save}
                  >
                    确认追加
                  </Button>
                  <Button
                    ref={cancelSelection}
                    type="button"
                    disabled={busy}
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      returnToSelection.current = true;
                      confirmDiscard(resetSelection);
                    }}
                  >
                    取消选择
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Label htmlFor="register-file">选择文件</Label>
                  <span id="register-file-help" className="text-muted-foreground font-normal">
                    PNG、JPEG 或 UTF-8 纯文本，最多 512 KiB
                  </span>
                </div>
                <Input
                  ref={fileInput}
                  type="file"
                  id="register-file"
                  disabled={!writable}
                  accept=".png,.jpg,.jpeg,.txt"
                  aria-describedby="register-file-scope register-file-help"
                  onChange={(event) => {
                    const selected = event.target.files?.[0];
                    event.target.value = "";
                    choose(selected);
                  }}
                />
              </>
            )}
          </div>
        )}
        {step && (
          <p role="status" className="text-muted-foreground text-sm">
            正在{step}…
          </p>
        )}
        {notice && (
          <p role="status" className="text-sm text-(--series-secondary)">
            {notice}
          </p>
        )}
        {error && <Failure failure={{ message: error, conflict: false }} />}
        {needsCheck && !busy && (
          <p role="alert">
            {file ? "已保留所选文件。请先刷新核对，本次请求不会自动重发。" : "请刷新核对清单后再操作。"}
          </p>
        )}
        {!needsCheck && changed && (
          <div className="space-y-2">
            <p role="alert">
              台账已更新至 V{list.registerVersion}，请重新读取台账。{file && "已保留所选文件，重读后需重新选择。"}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                confirmDiscard(() => {
                  close();
                  reload();
                })
              }
            >
              重读台账
            </Button>
          </div>
        )}
        {!needsCheck && moved && !changed && (
          <p role="alert">附件序号已变更，已保留所选文件。核对清单后，请取消选择并重新选取。</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">资料清单{!needsCheck && list && `（${list.version}）`}</h3>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            title="刷新核对资料清单"
            aria-label="刷新核对资料清单"
            onClick={refresh}
            disabled={busy}
          >
            <RefreshCw />
          </Button>
        </div>
        {list && !needsCheck && <AttachmentList items={list.items} busy={busy} download={download} />}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={locked} onClick={dismiss}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
