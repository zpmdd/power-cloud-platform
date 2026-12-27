import { useEffect, useState } from "react";

import { Download, Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { timestamp } from "@/lib/power";

import { ImagePreview } from "./image-preview";
import type { PhotoSession } from "./photo-requests";
import type { PhotoDetail, TrainingPhoto } from "./training-photo";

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

function Preview({ blob, name, filename, close }: { blob: Blob; name: string; filename: string; close: () => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  if (!url) return null;
  return (
    <ImagePreview
      src={url}
      name={name}
      close={close}
      download={
        <Button asChild size="icon-sm" variant="ghost">
          <a href={url} download={filename} title="下载原件" aria-label="下载原件">
            <Download />
          </a>
        </Button>
      }
    />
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
  const filename = `电力云平台-培训图片-${photo.id}.${photo.mime === "image/png" ? "png" : "jpg"}`;
  const [preview, setPreview] = useState<Blob>();
  const { execute, busy, failure } = useOperation({ readOnly: true });
  function open(download: boolean) {
    void execute(
      async (signal) => ({ file: await session.read(item, photo, signal), signal }),
      ({ file, signal }) => {
        if (!session.current(signal)) return;
        if (!download) {
          setPreview(file);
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
            上传原图 · V{photo.version} · 第 {photo.position} 张
          </summary>
          <p>
            图片号 {photo.id} · {photo.size.toLocaleString("zh-CN")} 字节
          </p>
          <p className="font-mono break-all select-all">SHA-256 {photo.sha256}</p>
        </details>
        {busy && <p role="status">正在读取原图并核对格式、长度和摘要…</p>}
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
          aria-label={`预览原图 ${photo.name}`}
          onClick={() => open(false)}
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
          <Preview blob={preview} name={photo.name} filename={filename} close={() => setPreview(undefined)} />
        )}
      </td>
    </tr>
  );
}

export function Originals({ session, item }: { session: PhotoSession; item: PhotoDetail }) {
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
          {item.photos.map((photo, index) => (
            <Original key={photo.id} session={session} item={item} photo={photo} index={index} />
          ))}
          {!item.photos.length && (
            <tr>
              <td colSpan={4} className="text-muted-foreground text-center">
                此培训记录尚未上传原图。
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
