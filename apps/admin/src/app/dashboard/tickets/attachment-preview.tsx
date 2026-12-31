import { type MouseEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { ChevronLeft, ChevronRight, FileText, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import type { Role } from "@/lib/power";

import { FileButton } from "../_components/controls";
import { PreviewDialog } from "../_components/preview-dialog";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { resumeArchiveTurn } from "./archive-list";

export type TicketAttachment = {
  id: string;
  filename: string;
  pageCount: number;
};

type Sheet = {
  heading: string;
  page: number;
  pageCount: number;
  fields: [string, string][];
  pdfBase64: string;
};

function TextPage({ sheet }: { sheet: Sheet }) {
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <h3 className="panel-title">{sheet.heading} · 虚构样例</h3>
      <dl className="divide-y">
        {sheet.fields.map(([key, value]) => (
          <div key={key} className="grid gap-1 py-2.5 sm:grid-cols-[5em_minmax(0,1fr)] sm:gap-2">
            <dt className="text-muted-foreground">{key}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground text-sm">仅供档案演示，禁止用于现场作业。</p>
    </div>
  );
}

function PdfPage({ sheet, zoom, continuous }: { sheet: Sheet; zoom: number; continuous: boolean }) {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    try {
      const data = atob(sheet.pdfBase64);
      if (!data.startsWith("%PDF-")) {
        setSrc(null);
        return;
      }
      const bytes = Uint8Array.from(data, (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setSrc(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      setSrc(null);
    }
  }, [sheet.pdfBase64]);

  if (src === null) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-destructive">
          无法打开本页 PDF，已显示同页文字。
        </p>
        <TextPage sheet={sheet} />
      </div>
    );
  }
  if (!src)
    return (
      <div role="status" className="aspect-[8/5]">
        正在准备 PDF…
      </div>
    );
  return (
    // 连续阅读时统一由外层接收滚轮，避免浏览器的单页 PDF 插件截走跨页滚动。
    <section
      aria-label="PDF 页面"
      className={
        continuous
          ? "w-full"
          : "bg-muted aspect-[8/5] max-h-[60dvh] min-h-44 w-full overflow-auto overscroll-contain rounded-lg border"
      }
    >
      <div style={{ width: `${zoom}%` }} className="mx-auto aspect-[8/5]">
        <object
          type="application/pdf"
          data={`${src}#toolbar=0&navpanes=0&view=Fit`}
          aria-label={`${sheet.heading}，第 ${sheet.page} 页，共 ${sheet.pageCount} 页`}
          tabIndex={continuous ? -1 : undefined}
          className={continuous ? "pointer-events-none block size-full" : "block size-full"}
        >
          <TextPage sheet={sheet} />
        </object>
      </div>
    </section>
  );
}

type AttachmentProps = { ticketPath: string; attachment: TicketAttachment };

function attachmentPath({ ticketPath, attachment }: AttachmentProps) {
  return `${ticketPath}/attachments/${encodeURIComponent(attachment.id)}`;
}

export function AttachmentTile(props: AttachmentProps) {
  const { filename, pageCount } = props.attachment;
  const sourceId = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="grid min-w-0 items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-4">
      <span className="text-muted-foreground">预览附件</span>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-describedby={sourceId}
        aria-label={`预览 PDF 附件 ${filename}，共 ${pageCount} 页`}
        className="focus-visible:ring-ring flex w-fit max-w-full min-w-0 items-center gap-3 rounded-lg text-left hover:underline focus-visible:ring-2"
        onClick={() => setOpen(true)}
      >
        <span className="bg-warning text-primary-foreground grid size-16 shrink-0 place-content-center justify-items-center rounded-md text-xs font-semibold">
          <FileText className="size-6" /> PDF
        </span>
        <span className="min-w-0 wrap-anywhere">
          {filename}
          <span className="text-muted-foreground block text-sm">
            <span id={sourceId}>程序生成的虚构档案 · 只读</span> · 共 {pageCount} 页
          </span>
        </span>
      </button>
      {open && (
        <PreviewDialog
          title={filename}
          actions={<FileButton path={attachmentPath(props)} filename={filename} attachment />}
          onClose={() => {
            setOpen(false);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }}
        >
          <AttachmentPreview {...props} continuous />
        </PreviewDialog>
      )}
    </div>
  );
}

type PageProps = {
  role: Role;
  path: string;
  page: number;
  count: number;
  pdf: boolean;
  zoom: number;
  continuous: boolean;
};

function AttachmentPage({ role, path, page, count, pdf, zoom, continuous }: PageProps) {
  const preview = useResource<Sheet>(role, `${path}/pages/${page}`);
  const sheet = preview.data;
  if (!sheet) {
    return (
      <div className="aspect-[8/5] min-h-44">
        <Pending {...preview} />
      </div>
    );
  }
  if (sheet.page !== page || sheet.pageCount !== count) {
    return <Pending error="附件页码与档案不符，请重新读取。" reload={preview.reload} />;
  }
  return pdf ? <PdfPage sheet={sheet} zoom={zoom} continuous={continuous} /> : <TextPage sheet={sheet} />;
}

export function AttachmentPreview(props: AttachmentProps & { continuous?: boolean }) {
  const { role } = useStation();
  return <AttachmentReader {...props} role={role} />;
}

export function readerStepFocus(source: HTMLButtonElement, opposite: HTMLButtonElement | null) {
  if (source.ownerDocument.activeElement !== source) return;
  return () => resumeArchiveTurn(source, opposite);
}

function useReaderSteps(value: number, min: number, max: number, step: number, change: (target: number) => void) {
  const lower = useRef<HTMLButtonElement>(null);
  const higher = useRef<HTMLButtonElement>(null);
  const pending = useRef<(() => void) | undefined>(undefined);

  // 等反向按钮启用后只交接一次，滚动更新页码不参与。
  useLayoutEffect(() => {
    pending.current?.();
    pending.current = undefined;
  });

  function move({ currentTarget }: MouseEvent<HTMLButtonElement>, target: number) {
    pending.current = readerStepFocus(currentTarget, target < value ? higher.current : lower.current);
    change(target);
  }
  return {
    decrease: {
      ref: lower,
      disabled: value <= min,
      onClick: (event: MouseEvent<HTMLButtonElement>) => move(event, value - step),
    },
    increase: {
      ref: higher,
      disabled: value >= max,
      onClick: (event: MouseEvent<HTMLButtonElement>) => move(event, value + step),
    },
  };
}

export function AttachmentReader({
  ticketPath,
  attachment,
  role,
  continuous = false,
}: AttachmentProps & { role: Role; continuous?: boolean }) {
  const path = attachmentPath({ ticketPath, attachment });
  const viewport = useRef<HTMLElement>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [textOnly, setTextOnly] = useState(false);
  const canPreview = typeof navigator !== "undefined" && navigator.pdfViewerEnabled;
  const pdf = canPreview && !textOnly;
  const count = attachment.pageCount;
  function jump(target: number) {
    setPage(target);
    const panel = viewport.current;
    const item = panel?.children.item(target - 1);
    if (panel && item instanceof HTMLElement) panel.scrollTo({ top: item.offsetTop, left: 0 });
  }

  function trackPage() {
    const panel = viewport.current;
    if (!panel) return;
    const { scrollTop, clientHeight, scrollHeight } = panel;
    if (scrollHeight <= clientHeight) return;
    if (scrollTop <= 0) return setPage(1);
    if (scrollTop + clientHeight >= scrollHeight - 1) return setPage(count);
    const middle = panel.getBoundingClientRect().top + clientHeight / 2;
    const index = Array.from(panel.children).findIndex((child) => child.getBoundingClientRect().bottom > middle);
    if (index >= 0) setPage(index + 1);
  }

  const pages = useReaderSteps(page, 1, count, 1, jump);
  const scale = useReaderSteps(zoom, 75, 300, 25, setZoom);
  const props = { role, path, count, pdf, zoom, continuous };
  return (
    <div className={continuous ? "@container flex h-full min-w-0 flex-col" : "@container min-w-0 space-y-3"}>
      {!continuous && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="min-w-0">
            <h3 className="font-medium wrap-anywhere">{attachment.filename}</h3>
            <p className="text-muted-foreground text-sm">PDF · 共 {attachment.pageCount} 页 · 下载包含全部页面</p>
          </div>
          <FileButton path={path} filename={attachment.filename} attachment />
        </div>
      )}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${continuous ? "bg-background border-b p-2" : ""}`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" {...pages.decrease}>
            <ChevronLeft className="hidden @xs:inline" />
            上一页
          </Button>
          <span className="text-sm tabular-nums" aria-live="polite">
            第 {page} / {attachment.pageCount} 页
          </span>
          <Button size="sm" variant="outline" {...pages.increase}>
            下一页
            <ChevronRight className="hidden @xs:inline" />
          </Button>
        </div>
        {pdf && (
          <div className="inline-flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="缩小 PDF" {...scale.decrease}>
              <ZoomOut />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="w-16 tabular-nums"
              title="恢复适合宽度"
              aria-label={`当前缩放 ${zoom}%，恢复适合宽度`}
              onClick={() => setZoom(100)}
            >
              {zoom}%
            </Button>
            <Button variant="outline" size="icon" aria-label="放大 PDF" {...scale.increase}>
              <ZoomIn />
            </Button>
          </div>
        )}
        {canPreview ? (
          <Button size="sm" variant="ghost" onClick={() => setTextOnly(!textOnly)}>
            {textOnly ? "查看 PDF" : "查看文字"}
          </Button>
        ) : (
          <span className="text-muted-foreground text-sm">当前浏览器未启用 PDF 预览，显示同页文字。</span>
        )}
      </div>
      {continuous ? (
        <section
          ref={viewport}
          aria-label="连续阅读 PDF，支持上下滚动翻页"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: 键盘用户需聚焦滚动区，才能连续阅读和横移放大后的页面。
          tabIndex={0}
          className="relative min-h-0 flex-1 space-y-3 overflow-auto overscroll-contain p-2"
          onScroll={trackPage}
        >
          {Array.from({ length: count }, (_, i) => i + 1).map((number) => (
            <article key={number} aria-label={`第 ${number} 页`} className="bg-background rounded-md shadow-sm">
              <p className="text-muted-foreground sticky left-0 w-fit px-3 py-1 text-sm">第 {number} 页 · 虚构档案</p>
              <AttachmentPage {...props} page={number} />
            </article>
          ))}
        </section>
      ) : (
        <AttachmentPage key={page} {...props} page={page} />
      )}
    </div>
  );
}
