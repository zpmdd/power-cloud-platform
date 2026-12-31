import { useEffect, useRef, useState } from "react";

import { Download } from "lucide-react";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOperation } from "@/hooks/use-resource";
import { timestamp } from "@/lib/power";

import { PreviewDialog } from "../_components/preview-dialog";
import { ImagePreview } from "./image-preview";
import type { PhotoSession } from "./photo-requests";
import { readPdf } from "./read-pdf";
import { RecordNumber } from "./record-number";
import { useTrainingOpener } from "./return-focus";
import { type PhotoDetail, type TrainingPhoto, uploadedOriginals } from "./training-photo";

export function PhotoInfo({ file }: { file: Pick<TrainingPhoto, "name" | "size" | "sha256"> }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="font-medium whitespace-pre-wrap">{file.name}</p>
      <p className="text-muted-foreground text-sm tabular-nums">
        {file.size.toLocaleString("zh-CN")} 字节 · SHA-256{" "}
        <span className="font-mono break-all select-all">{file.sha256}</span>
      </p>
    </div>
  );
}

function Preview({
  blob,
  name,
  filename,
  close,
  failure,
}: {
  blob: Blob | "loading";
  name: string;
  filename: string;
  close: () => void;
  failure?: string;
}) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (blob === "loading") return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  const download = url && (
    <Button asChild size="icon-sm" variant="ghost">
      <a href={url} download={filename} title="下载原件" aria-label="下载原件">
        <Download />
      </a>
    </Button>
  );
  if (blob !== "loading" && blob.type !== "application/pdf") {
    return url ? <ImagePreview src={url} name={name} close={close} download={download} /> : null;
  }
  return (
    <PreviewDialog title={name} onClose={close} actions={download}>
      {failure && (
        <p className="text-destructive p-4" role="alert">
          {failure}
        </p>
      )}
      {!failure && !url && (
        <p className="p-3 text-sm" role="status">
          正在读取并加载 PDF 原件…
        </p>
      )}
      {url && blob !== "loading" && <OriginalPdf file={blob} url={url} name={name} />}
    </PreviewDialog>
  );
}

export function turnPdfPage(source: HTMLButtonElement, opposite: HTMLButtonElement | null, turn: () => boolean) {
  const doc = source.ownerDocument;
  const focused = doc.activeElement === source;
  // PDF.js 同步通知页码变化，等两个按钮的禁用状态更新后再交接焦点。
  const changed = flushSync(turn);
  if (!changed || !focused || !source.disabled) return;
  if (!opposite?.isConnected || opposite.disabled) return;
  if (doc.activeElement === doc.body || doc.activeElement === source) opposite.focus({ preventScroll: true });
}

export function OriginalPdf({ file, url, name }: { file: Blob; url: string; name: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [styled, setStyled] = useState(false);
  const [mode, setMode] = useState<"continuous" | "native" | "failed">("continuous");
  const [viewer, setViewer] = useState<PDFViewer>();
  const [page, setPage] = useState(1);
  const native = typeof navigator !== "undefined" && navigator.pdfViewerEnabled;

  useEffect(() => {
    const container = panel.current;
    if (!styled || !container || mode !== "continuous") return;
    const controller = new AbortController();
    const { signal } = controller;
    const failed = () => {
      if (!signal.aborted) setMode("failed");
    };
    void readPdf(container, file, signal, setPage, failed)
      .then((reader) => {
        if (!signal.aborted) setViewer(reader);
      })
      .catch(failed);
    return () => controller.abort();
  }, [file, mode, styled]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <link
        rel="stylesheet"
        href="/pdfjs/web/pdf_viewer.css"
        onLoad={() => ("CSSScopeRule" in window ? setStyled(true) : setMode("failed"))}
        onError={() => setMode("failed")}
      />
      <div className="bg-background flex flex-wrap items-center gap-2 border-b p-2">
        {mode === "continuous" && viewer && (
          <>
            <Button
              ref={previous}
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={(event) => turnPdfPage(event.currentTarget, next.current, () => viewer.previousPage())}
            >
              上一页
            </Button>
            <span className="text-sm tabular-nums" aria-live="polite">
              第 {page} / {viewer.pagesCount} 页
            </span>
            <Button
              ref={next}
              size="sm"
              variant="outline"
              disabled={page >= viewer.pagesCount}
              onClick={(event) => turnPdfPage(event.currentTarget, previous.current, () => viewer.nextPage())}
            >
              下一页
            </Button>
          </>
        )}
        {mode === "continuous" && !viewer && <p role="status">正在加载 PDF 原件…</p>}
        {mode === "failed" && (
          <p role="alert">连续阅读不可用，{native ? "已切换至浏览器预览。" : "请下载原件查看。"}</p>
        )}
        {native && mode !== "failed" && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => {
              setViewer(undefined);
              setPage(1);
              setMode(mode === "continuous" ? "native" : "continuous");
            }}
          >
            {mode === "continuous" ? "浏览器预览" : "连续阅读"}
          </Button>
        )}
      </div>
      {mode === "continuous" ? (
        <div className="relative min-h-0 flex-1">
          <div
            ref={panel}
            className="training-pdf absolute inset-2 [scrollbar-gutter:stable] overflow-auto overscroll-contain [overflow-anchor:none]"
            role="document"
            aria-label={`培训 PDF 原件 ${name}`}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: 键盘用户需要聚焦文档区，才能使用翻页键连续阅读。
            tabIndex={0}
          >
            <div className="pdfViewer" />
          </div>
        </div>
      ) : (
        native && (
          <object
            type="application/pdf"
            data={`${url}#view=FitH&navpanes=0`}
            className="min-h-0 w-full flex-1"
            aria-label={`培训 PDF 原件 ${name}`}
          >
            <p className="p-4">此浏览器无法预览，请下载原件查看。</p>
          </object>
        )
      )}
    </div>
  );
}

function Original({
  session,
  item,
  photo,
  index,
}: {
  session: PhotoSession;
  item: PhotoDetail;
  photo: TrainingPhoto;
  index: number;
}) {
  const pdf = photo.mime === "application/pdf";
  const extension = photo.mime === "image/png" ? "png" : "jpg";
  const filename = pdf ? `电力云平台-培训原件-${photo.id}.pdf` : `电力云平台-培训图片-${photo.id}.${extension}`;
  const [preview, setPreview] = useState<Blob | "loading">();
  const previewOpener = useTrainingOpener(!!preview);
  const { execute, busy, failure } = useOperation({ readOnly: true });
  function open(download: boolean) {
    if (!download && pdf) setPreview("loading");
    void execute(
      async (signal) => ({ file: await session.read(item, photo, signal), signal }),
      ({ file, signal }) => {
        if (!session.current(signal)) return;
        if (!download) {
          // 读取期间已关闭 PDF 预览时，不再重新打开。
          setPreview((current) => (pdf && !current ? undefined : file));
          return;
        }
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        try {
          link.click();
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 0);
        }
      },
    );
  }
  return (
    <tr>
      <td>{index + 1}</td>
      <td className="max-w-96 min-w-48 wrap-anywhere whitespace-normal">
        <span className="font-medium whitespace-pre-wrap">{photo.name}</span>
        <details className="text-muted-foreground mt-1 text-sm">
          <summary className="cursor-pointer">
            {pdf ? "上传 PDF 原件" : `上传原图 · 第 ${photo.position} 张`} · V{photo.version}
          </summary>
          <p className="text-balance">
            <RecordNumber label="原件号" value={photo.id} />{" "}
            <span className="whitespace-nowrap">{photo.size.toLocaleString("zh-CN")} 字节</span>
          </p>
          <p className="font-mono break-all select-all">SHA-256 {photo.sha256}</p>
        </details>
        {busy && <p role="status">正在读取原件并核对格式、长度和摘要…</p>}
        {failure && (
          <p role="alert" className="text-destructive">
            {failure.message}
          </p>
        )}
      </td>
      <td>{timestamp(photo.uploadedAt)}</td>
      <td className="text-right">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`预览${pdf ? "PDF 原件" : "原图"} ${photo.name}`}
              onClick={(event) => {
                previewOpener.current = event.currentTarget;
                open(false);
              }}
            >
              预览
            </Button>
          </TooltipTrigger>
          <TooltipContent>预览</TooltipContent>
        </Tooltip>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          title="下载"
          aria-label={`下载原件 ${photo.name}`}
          onClick={() => open(true)}
        >
          下载
        </Button>
        {preview && (
          <Preview
            blob={preview}
            failure={failure?.message}
            name={photo.name}
            filename={filename}
            close={() => setPreview(undefined)}
          />
        )}
      </td>
    </tr>
  );
}

export function Originals({ session, item }: { session: PhotoSession; item: PhotoDetail }) {
  const rows = uploadedOriginals(item);
  return (
    <div className="overflow-x-auto">
      <table className="data-table" aria-label="附件列表">
        <thead>
          <tr>
            <th>序号</th>
            <th>文件名称</th>
            <th>上传时间</th>
            <th className="text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((photo, index) => (
            <Original key={photo.id} session={session} item={item} photo={photo} index={index} />
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={4} className="text-muted-foreground text-center">
                {item.pdfs ? "此培训记录尚未上传原件。" : "此培训记录尚未上传原图。"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
