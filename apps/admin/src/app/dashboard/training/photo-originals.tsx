import { useEffect, useState } from "react";

import { Download, Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { timestamp } from "@/lib/power";

import { PreviewDialog } from "../_components/preview-dialog";
import { ImagePreview } from "./image-preview";
import type { PhotoSession } from "./photo-requests";
import { useTrainingOpener } from "./return-focus";
import { type PhotoDetail, type TrainingPhoto, uploadedOriginals } from "./training-photo";

export function PhotoInfo({ file }: { file: Pick<TrainingPhoto, "name" | "size" | "sha256"> }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="font-medium whitespace-pre-wrap">{file.name}</p>
      <p className="text-muted-foreground text-xs tabular-nums">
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
  const [loading, setLoading] = useState(true);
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
  const supported = typeof navigator !== "undefined" && navigator.pdfViewerEnabled;
  return (
    <PreviewDialog title={name} onClose={close} actions={download}>
      {failure && (
        <p className="text-destructive p-4" role="alert">
          {failure}
        </p>
      )}
      {!failure && (!url || (supported && loading)) && (
        <p className="p-3 text-sm" role="status">
          正在读取并加载 PDF 原件…
        </p>
      )}
      {url && !supported && <p className="p-4">浏览器未启用 PDF 阅读器，请下载原件查看。</p>}
      {url && supported && (
        <object
          type="application/pdf"
          data={`${url}#view=FitH&navpanes=0`}
          className="h-full min-h-64 w-full"
          aria-label={`培训 PDF 原件 ${name}`}
          onLoad={() => setLoading(false)}
          onError={() => setLoading(false)}
        >
          <p className="p-4">此浏览器无法预览，请下载原件查看。</p>
        </object>
      )}
    </PreviewDialog>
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
        <details className="text-muted-foreground mt-1 text-xs">
          <summary className="cursor-pointer">
            {pdf ? "上传 PDF 原件" : `上传原图 · 第 ${photo.position} 张`} · V{photo.version}
          </summary>
          <p>
            原件号 {photo.id} · {photo.size.toLocaleString("zh-CN")} 字节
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
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={busy}
          title="预览"
          aria-label={`预览${pdf ? "PDF 原件" : "原图"} ${photo.name}`}
          onClick={(event) => {
            previewOpener.current = event.currentTarget;
            open(false);
          }}
        >
          <Eye />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={busy}
          title="下载"
          aria-label={`下载原件 ${photo.name}`}
          onClick={() => open(true)}
        >
          <Download />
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
