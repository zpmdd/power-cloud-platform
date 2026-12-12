import { useEffect, useState } from "react";

import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";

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
      <p className="text-muted-foreground text-xs">仅供档案演示，禁止用于现场作业。</p>
    </div>
  );
}

function PdfPage({ sheet, zoom }: { sheet: Sheet; zoom: number }) {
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
  if (!src) return <div role="status">正在准备 PDF…</div>;
  return (
    <section
      aria-label="PDF 页面"
      className="bg-muted aspect-[8/5] max-h-[60dvh] min-h-44 w-full overflow-auto overscroll-contain rounded-lg border"
    >
      <div style={{ width: `${zoom}%` }} className="mx-auto aspect-[8/5]">
        <object
          type="application/pdf"
          data={`${src}#toolbar=0&navpanes=0&view=Fit`}
          aria-label={`${sheet.heading}，第 ${sheet.page} 页，共 ${sheet.pageCount} 页`}
          className="block size-full"
        >
          <TextPage sheet={sheet} />
        </object>
      </div>
    </section>
  );
}

export function AttachmentPreview({ ticketPath, attachment }: { ticketPath: string; attachment: TicketAttachment }) {
  const { role } = useStation();
  const path = `${ticketPath}/attachments/${encodeURIComponent(attachment.id)}`;
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [textOnly, setTextOnly] = useState(false);
  const canPreview = typeof navigator !== "undefined" && navigator.pdfViewerEnabled;
  const preview = useResource<Sheet>(role, `${path}/pages/${page}`);

  return (
    <div className="@container min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="min-w-0">
          <h3 className="font-medium wrap-anywhere">{attachment.filename}</h3>
          <p className="text-muted-foreground text-xs">PDF · 共 {attachment.pageCount} 页 · 下载包含全部页面</p>
        </div>
        <FileButton path={path} filename={attachment.filename} attachment />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <ChevronLeft className="hidden @xs:inline" />
            上一页
          </Button>
          <span className="text-xs tabular-nums" aria-live="polite">
            第 {page} / {attachment.pageCount} 页
          </span>
          <Button size="sm" variant="outline" disabled={page >= attachment.pageCount} onClick={() => setPage(page + 1)}>
            下一页
            <ChevronRight className="hidden @xs:inline" />
          </Button>
        </div>
        {canPreview && !textOnly && (
          <div className="inline-flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              aria-label="缩小 PDF"
              disabled={zoom <= 75}
              onClick={() => setZoom(zoom - 25)}
            >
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
            <Button
              variant="outline"
              size="icon"
              aria-label="放大 PDF"
              disabled={zoom >= 300}
              onClick={() => setZoom(zoom + 25)}
            >
              <ZoomIn />
            </Button>
          </div>
        )}
        {canPreview ? (
          <Button size="sm" variant="ghost" onClick={() => setTextOnly(!textOnly)}>
            {textOnly ? "查看 PDF" : "查看文字"}
          </Button>
        ) : (
          <span className="text-muted-foreground text-xs">当前浏览器未启用 PDF 预览，显示同页文字。</span>
        )}
      </div>
      {!preview.data && (
        <div className="aspect-[8/5] max-h-[60dvh] min-h-44">
          <Pending {...preview} />
        </div>
      )}
      {preview.data &&
        (canPreview && !textOnly ? (
          <PdfPage key={page} sheet={preview.data} zoom={zoom} />
        ) : (
          <TextPage sheet={preview.data} />
        ))}
    </div>
  );
}
