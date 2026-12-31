import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { PreviewDialog } from "../_components/preview-dialog";
import { ImagePreview } from "./image-preview";
import { turnPdfPage } from "./photo-originals";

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

function TextPage({ sheet, showHeading = false }: { sheet: Sheet; showHeading?: boolean }) {
  return (
    <div className="space-y-2 rounded-lg border px-2 sm:p-4">
      {showHeading && <h3 className="pt-2 font-medium wrap-anywhere sm:pt-0">{sheet.heading} · 虚构样例</h3>}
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

export function SummaryPager({
  index,
  count,
  heading,
  change,
}: {
  index: number;
  count: number;
  heading: string;
  change: (index: number) => void;
}) {
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  function turn(source: HTMLButtonElement, opposite: HTMLButtonElement | null, target: number) {
    turnPdfPage(source, opposite, () => {
      change(target);
      return true;
    });
  }
  return (
    <div className="flex w-full items-center justify-between gap-1 sm:w-auto sm:gap-2">
      <Button
        ref={previous}
        size="sm"
        variant="outline"
        disabled={index === 0}
        onClick={(event) => turn(event.currentTarget, next.current, index - 1)}
      >
        上一页
      </Button>
      <span aria-live="polite" aria-atomic="true" className="text-center text-sm tabular-nums">
        第 {index + 1} / {count} 页<span className="sr-only"> · {heading}</span>
      </span>
      <Button
        ref={next}
        size="sm"
        variant="outline"
        disabled={index + 1 === count}
        onClick={(event) => turn(event.currentTarget, previous.current, index + 1)}
      >
        下一页
      </Button>
    </div>
  );
}

function PdfPage({ sheet, page }: { sheet: Sheet; page: number }) {
  const url = usePdf(sheet.pdfBase64);
  if (url === null)
    return (
      <>
        <p role="alert" className="text-destructive text-sm">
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
        <div className="space-y-3 p-2 sm:p-3">
          {(continuous ? pages : [sheet]).map((entry) => (
            <TextPage key={entry.page ?? entry.heading} sheet={entry} showHeading={continuous} />
          ))}
        </div>
      );
    if (!continuous) return <PdfPage sheet={sheet} page={index + 1} />;
    return (
      <object
        type="application/pdf"
        data={`${full}#view=FitH&navpanes=0`}
        className="block h-full w-full"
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
      <Button size="sm" variant="ghost" asChild>
        <a href={url} download={attachment.name} aria-label={label} title={label}>
          下载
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
                  size="sm"
                  variant="ghost"
                  title="预览"
                  aria-label="预览进度图"
                  onClick={() => setPreview("image")}
                >
                  预览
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
                  size="sm"
                  variant="ghost"
                  title="预览"
                  aria-label="预览 PDF"
                  onClick={() => {
                    setLoading(true);
                    setPreview("pdf");
                  }}
                >
                  预览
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
          <div className="flex h-full min-h-0 flex-col">
            <div className="bg-popover flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1.5">
              <span className="mr-auto text-sm">生成摘要{continuous && ` · 共 ${pages.length} 页`}</span>
              {canPreview && full && !textOnly && continuous && loading && (
                <span role="status" className="text-sm">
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
                <span className="text-muted-foreground text-sm">PDF 预览不可用，显示同页文字。</span>
              )}
              {!continuous && (
                <SummaryPager index={index} count={pages.length} heading={sheet.heading} change={setIndex} />
              )}
            </div>
            {/* 只在翻页时重建 PDF 和文字共用的滚动区，同页切换阅读方式保留位置。 */}
            <section
              key={index}
              aria-label="培训摘要正文"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: 键盘用户可从翻页按钮进入正文滚动阅读。
              tabIndex={0}
              className="focus-visible:outline-ring min-h-20 flex-1 overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2"
            >
              {!continuous && <h3 className="px-2 pt-1 font-medium wrap-anywhere">{sheet.heading} · 虚构样例</h3>}
              {pdfContent()}
            </section>
          </div>
        </PreviewDialog>
      )}
    </>
  );
}
