import { useEffect, useState } from "react";

import Image from "next/image";

import { ChevronLeft, ChevronRight, Download, FileText } from "lucide-react";

import { Button } from "@/components/ui/button";

type Sheet = { heading: string; fields: [string, string][]; pdfBase64: string };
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
  const [preview, setPreview] = useState(false);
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
  return (
    <div className="space-y-3">
      <Image
        unoptimized
        src={imageSrc}
        width={840}
        height={220}
        className="h-auto w-full"
        alt="培训进度示意图，展示课程登记、人员签到和效果评估"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" asChild>
          <a href={imageSrc} download={image.name}>
            <Download />
            下载进度图
          </a>
        </Button>
        <Button size="sm" aria-expanded={preview} onClick={() => setPreview(!preview)}>
          <FileText />
          {preview ? "收起 PDF" : "预览 PDF"}
        </Button>
        {full && (
          <Button size="sm" variant="outline" asChild>
            <a href={full} download={pdf.name}>
              <Download />
              下载 PDF
            </a>
          </Button>
        )}
        <span className="text-muted-foreground text-xs">共 {pages.length} 页 · 下载包含全部页面</span>
      </div>
      {full === null && (
        <p role="alert" className="text-destructive">
          整份 PDF 无法下载，请重新打开详情。
        </p>
      )}
      {preview && (
        <div className="space-y-3 border-t pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={!index} onClick={() => setIndex(index - 1)}>
                <ChevronLeft />
                上一页
              </Button>
              <span aria-live="polite" className="text-xs tabular-nums">
                第 {index + 1} / {pages.length} 页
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
            </div>
            <span className="text-sm font-medium">{sheet.heading}</span>
            {canPreview ? (
              <Button size="sm" variant="ghost" onClick={() => setTextOnly(!textOnly)}>
                {textOnly ? "查看 PDF" : "查看文字"}
              </Button>
            ) : (
              <span className="text-muted-foreground text-xs">浏览器未启用 PDF 预览，显示同页文字。</span>
            )}
          </div>
          {canPreview && !textOnly ? (
            <PdfPage key={index} sheet={sheet} page={index + 1} />
          ) : (
            <TextPage sheet={sheet} />
          )}
        </div>
      )}
    </div>
  );
}
