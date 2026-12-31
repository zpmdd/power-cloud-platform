import { useId, useLayoutEffect, useRef, useState } from "react";

import { Plus, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ApiError, errorMessage } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { useSidebarSections } from "../_components/sidebar/section-navigation";
import { useBusinessView } from "../_components/workspace/business-view";
import { useMenuApplication } from "../_components/workspace/menu-application";
import type { Page } from "../_components/workspace/navigation";
import { Originals, PhotoInfo } from "./photo-originals";
import { type PhotoSession, photoSession } from "./photo-requests";
import { RecordNumber } from "./record-number";
import { resumeOriginalFocus } from "./return-focus";
import {
  canAppendOriginals,
  canMaintainLesson,
  type PhotoDetail,
  photoLimit,
  prepareOriginal,
  type SelectedPhoto,
} from "./training-photo";

type PendingPhoto = SelectedPhoto & { key: string };
type Step = "edit" | "confirm" | "unknown" | "conflict";

const blockedReason: Partial<Record<number, string>> = {
  403: "当前身份无权追加",
  404: "本站未找到该培训记录",
  409: "培训记录已变更",
};

export function completedOriginalsHint(target?: Page) {
  const reason = "已完成的培训在工作台只读。";
  return target?.id === "training" ? `${reason}可在“${target.title}”追加原件。` : reason;
}

export function usePhotos(item: PhotoDetail | undefined, saved: (item: PhotoDetail) => void) {
  const { role, station } = useStation();
  const workspace = !!useBusinessView();
  const menu = useMenuApplication();
  const { related } = useSidebarSections();
  const canAppend = item && canAppendOriginals(item) && canMaintainLesson(role, workspace, item.workStatus);
  const maintenanceHint =
    role === "operator"
      ? completedOriginalsHint(menu && !menu.status?.checking ? related?.target : undefined)
      : "原件只读，仅本站运行员可追加。";
  const [session] = useState(() => photoSession(role, station.id));
  const input = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);
  const photoButton = useRef<HTMLButtonElement>(null);
  const pdfButton = useRef<HTMLButtonElement>(null);
  const stepButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<HTMLButtonElement>(null);
  const confirmationId = useId();
  const active = useRef<AbortController | null>(null);
  const mounted = useRef<boolean>(false);
  const [files, setFiles] = useState<PendingPhoto[]>([]);
  const [step, setStep] = useState<Step>("edit");
  const [batch, setBatch] = useState<ReturnType<PhotoSession["batch"]>>();
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState("");
  useLayoutEffect(() => {
    if (busy || !returnTo.current) return;
    const button = returnTo.current;
    returnTo.current = null;
    resumeOriginalFocus(button, stepButton.current);
  });

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);

  const selectingPdf = files[0]?.mime === "application/pdf";
  const locked = step === "unknown" || step === "conflict";
  const dirty = !!busy || files.length > 0;
  useScopeChangeNotice(dirty ? "请先处理培训原件或关闭详情后再切换。" : undefined, { month: true, navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    step === "unknown"
      ? "追加结果尚未核实。关闭后将刷新列表，请先重新查看已上传清单，避免重复追加。"
      : "关闭后会丢弃本次选择的文件，已上传原件不受影响。",
  );
  function requestClose(close: () => void, refresh: () => void) {
    if (active.current) {
      toast.info("请等待读取或核对完成。");
      return;
    }
    confirmDiscard(locked ? refresh : close);
  }

  async function run(message: string, work: (signal: AbortSignal) => Promise<void>) {
    if (!mounted.current || active.current || !item || !canAppend || item.stationId !== station.id) return;
    const controller = new AbortController();
    const { signal } = controller;
    if (!session.current(signal)) return;
    active.current = controller;
    setBusy(message);
    setFailure("");
    try {
      await work(signal);
    } finally {
      active.current = null;
      if (session.current(signal)) setBusy("");
    }
  }

  function select(additions: File[], pdf = false) {
    if (!additions.length || step !== "edit") return;
    if ((pdf && (!item?.pdfs || files.length || additions.length !== 1)) || selectingPdf) {
      setFailure("PDF 原件须单独追加，请先处理已选文件。");
      return;
    }
    if (additions.length + files.length > photoLimit) {
      setFailure("本次最多追加 3 张，已保留此前选择。请减少新选图片。");
      return;
    }
    void run("正在读取原始文件并计算摘要…", async (signal) => {
      returnTo.current = pdf ? pdfButton.current : photoButton.current;
      const next: PendingPhoto[] = [];
      try {
        for (const file of additions) {
          const photo = await prepareOriginal(file, signal);
          if (!session.current(signal)) return;
          if (pdf !== (photo.mime === "application/pdf")) throw new ApiError("请按对应的文件类型选择原件。", 400);
          next.push({ ...photo, key: crypto.randomUUID() });
        }
        setFiles([...files, ...next]);
      } catch (error) {
        if (!session.current(signal)) return;
        const reason = error instanceof ApiError ? error.message : "无法读取原文件，请重新选择。";
        setFailure(`新选第 ${next.length + 1} 份未通过。${reason}本次新选原件均未加入。`);
      }
    });
  }

  function submit() {
    if (!batch || (step !== "confirm" && step !== "unknown")) return;
    const check = step === "unknown";
    void run(check ? "正在只读核对本轮原件…" : "正在追加并按编号核对原件，请勿重复提交…", async (signal) => {
      try {
        const next = await (check ? batch.check(signal) : batch.submit(signal));
        if (!session.current(signal)) return;
        setFiles([]);
        setStep("edit");
        setBatch(undefined);
        saved(next);
        if (check) toast.info("该版本的原件与所选内容一致，未再次提交。账号模式下，管理者可查站内操作记录。");
        else
          toast.success(
            selectingPdf
              ? "已追加培训 PDF，并按编号核对了原件。"
              : `已追加 ${files.length} 张培训原图，并按编号核对了内容。`,
          );
      } catch (error) {
        if (!session.current(signal)) return;
        const status = error instanceof ApiError ? error.status : 0;
        if (!check && status === 400) {
          setStep("edit");
          setBatch(undefined);
          setFailure(errorMessage(error));
        } else if (!check && blockedReason[status]) {
          setStep("conflict");
          setFailure(`${blockedReason[status]}，本次未追加原件。关闭详情后列表会自动刷新，请核对后再选择文件。`);
        } else {
          setStep("unknown");
          const reason = error instanceof ApiError ? error.message : "未收到可核实的服务响应。";
          setFailure(`${reason} 追加结果未核实。请只读核对，勿重复追加。`);
        }
      }
    });
  }

  const section = item && (
    <section className="space-y-3 border-t pt-4">
      <h3 className="font-medium">
        原件 · 图片 {item.photos.length} 张{item.pdfs && ` · PDF ${item.pdfs.length} 份`}
      </h3>
      {!item.pdfs && <p className="text-muted-foreground text-sm">当前服务不支持 PDF 原件清单。</p>}
      <Originals key={item.version} session={session} item={item} />
      <p className="text-muted-foreground text-sm leading-relaxed">附件仅供虚构演示，不证明个人签到或审批。</p>
      {canAppend ? (
        <div className="bg-muted/30 space-y-2 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-sm font-medium">
              {locked ? "待核对" : "追加原件"}
              {!!files.length && ` · ${files.length} ${selectingPdf ? "份 PDF" : "张图片"}`}
            </p>
            {step === "edit" && (
              <>
                <input
                  ref={input}
                  type="file"
                  className="hidden"
                  aria-label="选择培训原图"
                  accept="image/png,image/jpeg,.png,.jpeg,.jpg"
                  multiple
                  disabled={!!busy || selectingPdf || files.length === photoLimit}
                  onChange={(event) => {
                    const additions = Array.from(event.currentTarget.files ?? []);
                    event.currentTarget.value = "";
                    select(additions);
                  }}
                />
                <Button
                  ref={photoButton}
                  size="sm"
                  variant="outline"
                  disabled={!!busy || selectingPdf || files.length === photoLimit}
                  onClick={() => input.current?.click()}
                >
                  <Plus />
                  选择原图
                </Button>
                {item.pdfs && (
                  <>
                    <input
                      ref={pdfInput}
                      className="hidden"
                      type="file"
                      accept="application/pdf,.pdf"
                      aria-label="选择培训 PDF 原件"
                      disabled={!!busy || !!files.length}
                      onChange={(event) => {
                        const files = Array.from(event.currentTarget.files ?? []);
                        event.currentTarget.value = "";
                        select(files, true);
                      }}
                    />
                    <Button
                      ref={pdfButton}
                      size="sm"
                      variant="outline"
                      disabled={!!busy || !!files.length}
                      onClick={() => pdfInput.current?.click()}
                    >
                      <Plus />
                      选择 PDF 原件
                    </Button>
                  </>
                )}
              </>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            每批 1–3 张 PNG/JPEG{item.pdfs && "，或单独 1 份 PDF"}，单件上限 512 KiB。
            原件原样保留，勿含现场照片、人员资料或相关元数据。
          </p>
          {!!files.length && (
            <ol className="divide-y">
              {files.map((file, i) => (
                <li key={file.key} className="flex items-start gap-2 py-2 text-sm">
                  <span className="text-muted-foreground tabular-nums">{i + 1}.</span>
                  <PhotoInfo file={file} />
                  {step === "edit" && (
                    <Button
                      size="sm"
                      className="ml-auto"
                      variant="ghost"
                      disabled={!!busy}
                      aria-label={`移除第 ${i + 1} 份${file.name}`}
                      onClick={() => {
                        returnTo.current = selectingPdf ? pdfButton.current : photoButton.current;
                        setFiles(files.filter((row) => row !== file));
                        setFailure("");
                      }}
                    >
                      <X />
                      移除
                    </Button>
                  )}
                </li>
              ))}
            </ol>
          )}
          {busy && (
            <p role="status" className="text-sm">
              {busy}
            </p>
          )}
          {failure && (
            <p role="alert" className="text-destructive text-sm">
              {failure}
            </p>
          )}
          {step === "confirm" && (
            <p id={confirmationId} className="text-sm text-balance">
              <RecordNumber label={`本站培训号 V${item.version}`} value={item.id} />{" "}
              核对顺序与摘要后整批追加，不能删除或替换。
            </p>
          )}
          {!!files.length && (
            <div className="flex flex-wrap justify-end gap-2">
              {step === "edit" && (
                <Button
                  ref={stepButton}
                  size="sm"
                  disabled={!!busy}
                  onClick={() => {
                    returnTo.current = stepButton.current;
                    setFailure("");
                    setBatch(session.batch(item, files));
                    setStep("confirm");
                  }}
                >
                  核对追加清单
                </Button>
              )}
              {step === "confirm" && (
                <>
                  <Button
                    ref={stepButton}
                    aria-describedby={confirmationId}
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() => {
                      returnTo.current = stepButton.current;
                      setStep("edit");
                      setBatch(undefined);
                    }}
                  >
                    返回修改
                  </Button>
                  <Button size="sm" disabled={!!busy} onClick={submit}>
                    确认追加 {selectingPdf ? "1 份 PDF" : `${files.length} 张`}
                  </Button>
                </>
              )}
              {step === "unknown" && (
                <Button size="sm" variant="outline" disabled={!!busy} onClick={submit}>
                  只读核对
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">{canAppendOriginals(item) ? maintenanceHint : "原件只读。"}</p>
      )}
    </section>
  );
  return { requestClose, discardDialog, section, busy };
}
