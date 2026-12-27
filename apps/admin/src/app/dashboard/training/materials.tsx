import { useEffect, useState } from "react";

import { ChevronLeft, ChevronRight, Download, Eye } from "lucide-react";

import { Button } from "@/components/ui/button";

import { PreviewDialog } from "../_components/preview-dialog";
import { ImagePreview } from "./image-preview";

type Sheet = { page?: number; heading: string; fields: [string, string][]; pdfBase64: string };
export type Attachment = { name: string; mime: string; base64: string; pages?: Sheet[] };

function usePdf(base64: string) {
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    try {
      const data = atob(base64);
      if (!data.startsWith("%PDF-")) {
        setUrl(null);
        return;
      }
      const bytes = Uint8Array.from(data, (char) => char.charCodeAt(0));
      const next = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setUrl(next);
      return () => URL.revokeObjectURL(next);
    } catch {
      setUrl(null);
    }
  }, [base64]);
  return url;
}

function TextPage({ sheet }: { sheet: Sheet }) {
  return (
    <div className="space-y-2 rounded-lg border p-4">
      <h3 className="font-medium">{sheet.heading} · 虚构样例</h3>
      <dl className="divide-y">
        {sheet.fields.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[6em_minmax(0,1fr)] gap-2 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function PdfPage({ sheet, page }: { sheet: Sheet; page: number }) {
  const url = usePdf(sheet.pdfBase64);
  if (url === null)
    return (
      <>
        <p role="alert" className="text-destructive text-xs">
          此页 PDF 无法打开，已显示同页文字。
        </p>
        <TextPage sheet={sheet} />
      </>
    );
  if (!url) return <p role="status">正在准备预览…</p>;
  return (
    <object
      type="application/pdf"
      data={`${url}#view=Fit&toolbar=0&navpanes=0`}
      className="bg-muted aspect-[8/5] max-h-[58dvh] min-h-56 w-full rounded-lg border"
      aria-label={`培训 PDF 第 ${page} 页`}
    >
      <TextPage sheet={sheet} />
    </object>
  );
}

export function Materials({
  attachments,
  title,
  content,
  assessment,
}: {
  attachments: [Attachment, Attachment];
  title: string;
  content: string;
  assessment: string;
}) {
  const [image, pdf] = attachments;
  const [preview, setPreview] = useState<"image" | "pdf">();
  const [continuous, setContinuous] = useState(true);
  const [loading, setLoading] = useState(false);
  const [index, setIndex] = useState(0);
  const [textOnly, setTextOnly] = useState(false);
  const full = usePdf(pdf.base64);
  const pages: Sheet[] = pdf.pages?.length
    ? pdf.pages
    : [
        {
          heading: title,
          fields: [
            ["培训内容", content],
            ["效果评估", assessment || "待填写"],
          ],
          pdfBase64: pdf.base64,
        },
      ];
  const sheet = pages[index];
  const canPreview = typeof navigator !== "undefined" && navigator.pdfViewerEnabled;
  const imageSrc = `data:${image.mime};base64,${image.base64}`;
  function pdfContent() {
    if (full === undefined)
      return (
        <p role="status" className="p-4">
          正在准备预览…
        </p>
      );
    if (!canPreview || textOnly || !full)
      return (
        <div className="space-y-3 p-3">
          {(continuous ? pages : [sheet]).map((entry) => (
            <TextPage key={entry.page ?? entry.heading} sheet={entry} />
          ))}
        </div>
      );
    if (!continuous) return <PdfPage key={index} sheet={sheet} page={index + 1} />;
    return (
      <object
        type="application/pdf"
        data={`${full}#view=FitH&navpanes=0`}
        className="h-[calc(100%-3.5rem)] min-h-64 w-full"
        aria-label="培训 PDF 完整摘要"
        onLoad={() => setLoading(false)}
        onError={() => {
          setLoading(false);
          setTextOnly(true);
        }}
      >
        <p className="p-4">若无法显示文档，请选择“查看文字”或下载完整 PDF。</p>
      </object>
    );
  }
  function download(attachment: Attachment, url: string | null | undefined, label: string) {
    if (!url) return null;
    return (
      <Button size="icon-sm" variant="ghost" asChild>
        <a href={url} download={attachment.name} aria-label={label} title={label}>
          <Download />
        </a>
      </Button>
    );
  }
  return (
    <>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label="自动生成材料">
          <thead>
            <tr>
              <th>序号</th>
              <th>文件名称</th>
              <th>来源</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>1</td>
              <td className="min-w-44 wrap-anywhere whitespace-normal">{image.name}</td>
              <td>生成进度图</td>
              <td className="text-right">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title="预览"
                  aria-label="预览进度图"
                  onClick={() => setPreview("image")}
                >
                  <Eye />
                </Button>
                {download(image, imageSrc, "下载进度图")}
              </td>
            </tr>
            <tr>
              <td>2</td>
              <td className="min-w-44 wrap-anywhere whitespace-normal">{pdf.name}</td>
              <td>生成摘要 · {pages.length} 页</td>
              <td className="text-right">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title="预览"
                  aria-label="预览 PDF"
                  onClick={() => {
                    setLoading(true);
                    setPreview("pdf");
                  }}
                >
                  <Eye />
                </Button>
                {download(pdf, full, "下载完整 PDF")}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {full === null && (
        <p role="alert" className="text-destructive">
          整份 PDF 无法下载，请重新打开详情。
        </p>
      )}
      {preview === "image" && (
        <ImagePreview
          name={image.name}
          alt="培训进度示意图，展示课程登记、人员签到和效果评估"
          src={imageSrc}
          download={download(image, imageSrc, "下载进度图")}
          close={() => setPreview(undefined)}
        />
      )}
      {preview === "pdf" && (
        <PreviewDialog
          title={pdf.name}
          onClose={() => setPreview(undefined)}
          actions={download(pdf, full, "下载完整 PDF")}
        >
          <div className="bg-popover sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b p-2">
            <span className="mr-auto text-xs">生成摘要 · 共 {pages.length} 页</span>
            {canPreview && full && !textOnly && continuous && loading && (
              <span role="status" className="text-xs">
                正在加载 PDF…
              </span>
            )}
            {pages.length > 1 && (
              <Button size="sm" variant="outline" onClick={() => setContinuous(!continuous)}>
                {continuous ? "逐页查看" : "连续阅读"}
              </Button>
            )}
            {canPreview && full ? (
              <Button size="sm" variant="outline" onClick={() => setTextOnly(!textOnly)}>
                {textOnly ? "查看 PDF" : "查看文字"}
              </Button>
            ) : (
              <span className="text-muted-foreground text-xs">PDF 预览不可用，显示同页文字。</span>
            )}
            {!continuous && (
              <>
                <Button size="sm" variant="outline" disabled={!index} onClick={() => setIndex(index - 1)}>
                  <ChevronLeft />
                  上一页
                </Button>
                <span aria-live="polite" className="text-xs tabular-nums">
                  第 {index + 1} / {pages.length} 页 · {sheet.heading}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={index + 1 === pages.length}
                  onClick={() => setIndex(index + 1)}
                >
                  下一页
                  <ChevronRight />
                </Button>
              </>
            )}
          </div>
          {pdfContent()}
        </PreviewDialog>
      )}
    </>
  );
}
