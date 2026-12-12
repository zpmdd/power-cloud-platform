import { useEffect, useState } from "react";

import Image from "next/image";

import { Download, Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useOperation } from "@/hooks/use-resource";
import { timestamp } from "@/lib/power";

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

function Preview({ blob, name }: { blob: Blob; name: string }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  if (failed)
    return (
      <p role="alert" className="text-destructive">
        浏览器无法显示此图片，请核对原件。
      </p>
    );
  if (!url) return null;
  return (
    <Image
      unoptimized
      src={url}
      width={840}
      height={560}
      className="bg-muted max-h-[50dvh] w-full rounded-md object-contain"
      alt={name}
      onError={() => setFailed(true)}
    />
  );
}

function Original({ session, item, photo }: { session: PhotoSession; item: PhotoDetail; photo: TrainingPhoto }) {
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
        link.download = `电力云平台-培训图片-${photo.id}.${photo.mime === "image/png" ? "png" : "jpg"}`;
        try {
          link.click();
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 0);
        }
      },
    );
  }
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-muted-foreground text-xs">
          V{photo.version} · 第 {photo.position} 张 · {timestamp(photo.uploadedAt)}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-expanded={!!preview}
            onClick={() => (preview ? setPreview(undefined) : open(false))}
          >
            <Eye />
            {preview ? "收起原图" : "预览原图"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => open(true)}>
            <Download />
            下载原件
          </Button>
        </div>
      </div>
      <PhotoInfo file={photo} />
      <p className="text-muted-foreground text-xs">
        图片号 <span className="font-mono select-all">{photo.id}</span>
      </p>
      {busy && (
        <p role="status" className="text-muted-foreground text-xs">
          正在读取原图并核对格式、长度和摘要…
        </p>
      )}
      {failure && (
        <p role="alert" className="text-destructive text-sm">
          {failure.message}
        </p>
      )}
      {preview && <Preview blob={preview} name={photo.name} />}
    </li>
  );
}

export function Originals({ session, item }: { session: PhotoSession; item: PhotoDetail }) {
  if (!item.photos.length) return <p className="text-muted-foreground text-sm">此培训记录尚未上传原图。</p>;
  return (
    <ol className="divide-y">
      {item.photos.map((photo) => (
        <Original key={photo.id} session={session} item={item} photo={photo} />
      ))}
    </ol>
  );
}
