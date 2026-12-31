import { useEffect, useId, useMemo, useState } from "react";

import Image from "next/image";

import { Download, Expand, Maximize, RefreshCw, RotateCcw, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { ApiError, errorMessage, fetchFile, stationPath } from "@/lib/api";
import type { PhotoRef, Station, Task } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { useBusinessView } from "../../_components/workspace/business-view";
import { repeatedPhotoNames, validPhotoGroup } from "./photo-checks";
import { maxPhotoBytes, type Photo, supportedImage } from "./photo-files";
import { readTaskPhoto } from "./photo-originals";
import { linkedPhotoRecord, PhotoRecord, WorkRecordWindow } from "./photo-record";

type Owner = { taskId: string; task?: Task; defectId?: never } | { defectId: string; taskId?: never; task?: never };

type ReviewProps = {
  src: string;
  name: string;
  failed: () => void;
  source?: { task: Task; photo: PhotoRef; station: Pick<Station, "id" | "name"> };
};

type PhotoSize = { width: number; height: number };

export function reviewPhotoView(scale: number, angle: number, original?: PhotoSize) {
  const side = angle % 180 !== 0;
  const width = original ? (original.width * scale) / 100 : `${scale}%`;
  const height = original ? (original.height * scale) / 100 : `${scale}%`;
  const basis = original ? "原图" : "适配";
  const mode = original ? "原始尺寸 1:1" : "适应整图";
  return {
    frame: { width: side ? height : width, height: side ? width : height },
    image: {
      width: side ? "100cqh" : "100cqw",
      height: side ? "100cqw" : "100cqh",
      transform: `rotate(${angle}deg)`,
    },
    status: scale === 100 ? mode : `${basis} × ${scale}%`,
    nextOriginal: !original && scale === 100,
  };
}

export function ReviewPhoto(props: ReviewProps) {
  return <ReviewPhotoViewer key={props.src} {...props} />;
}

function ReviewPhotoViewer({ src, name, failed, source }: ReviewProps) {
  const record = useMemo(() => source && linkedPhotoRecord(source.task, source.photo, source.station), [source]);
  const recordId = useId();
  const [showRecord, setShowRecord] = useState(false);
  const [scale, zoom] = useState(100);
  const [angle, rotate] = useState(0);
  const [natural, setNatural] = useState<PhotoSize>();
  const [original, setOriginal] = useState(false);
  const view = reviewPhotoView(scale, angle, original ? natural : undefined);
  const action = view.nextOriginal ? "查看原始尺寸" : "适应整图";
  return (
    <>
      <div className="relative min-w-0">
        <div className="bg-muted flex h-[min(60dvh,40rem)] min-w-0 overflow-auto rounded-lg">
          <div className="[container-type:size] relative m-auto shrink-0 overflow-hidden" style={view.frame}>
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={view.image}>
              <Image
                unoptimized
                fill
                src={src}
                alt={name}
                className="object-contain"
                onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
                  if (width && height) setNatural({ width, height });
                }}
                onError={failed}
              />
            </div>
          </div>
        </div>
        {record && <WorkRecordWindow id={recordId} open={showRecord} record={record} />}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="缩小"
          disabled={scale <= 50}
          onClick={() => zoom(scale - 25)}
        >
          <ZoomOut />
        </Button>
        <span className="text-xs tabular-nums" role="status">
          {view.status}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="放大"
          disabled={scale >= 300}
          onClick={() => zoom(scale + 25)}
        >
          <ZoomIn />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={action}
          title={`${action}（保留旋转方向）`}
          disabled={view.nextOriginal && !natural}
          onClick={() => {
            setOriginal(view.nextOriginal);
            zoom(100);
          }}
        >
          <Maximize />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="逆时针旋转"
          onClick={() => rotate(angle - 90)}
        >
          <RotateCcw />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label="顺时针旋转"
          onClick={() => rotate(angle + 90)}
        >
          <RotateCw />
        </Button>
        {record && (
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            aria-controls={recordId}
            aria-describedby={showRecord ? recordId : undefined}
            aria-expanded={showRecord}
            onClick={() => setShowRecord((shown) => !shown)}
          >
            {showRecord ? "隐藏工作记录" : "显示工作记录"}
          </Button>
        )}
      </div>
      {record && <PhotoRecord record={record} />}
    </>
  );
}

function Preview({
  taskId,
  task,
  basePath,
  label,
  photo,
  position,
  source,
}: {
  taskId?: string;
  task?: Task;
  basePath: string;
  label: string;
  photo: Photo;
  position: string;
  source: string;
}) {
  const { role, station } = useStation();
  const review = useBusinessView() === "inspection-review";
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState("");
  const src = "id" in photo ? url : photo.dataUrl;
  const path = "id" in photo ? `${basePath}/${encodeURIComponent(photo.id)}` : undefined;
  const mime = "id" in photo ? photo.mime : undefined;
  const size = photo.size;

  useEffect(() => {
    if (!path || error || !("id" in photo)) return;
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl: string | undefined;
    const original = taskId
      ? readTaskPhoto(role, station.id, taskId, photo, signal, task)
      : fetchFile(role, path, signal);
    void original
      .then((blob) => {
        if (signal.aborted) return;
        if (!supportedImage(blob.type) || blob.type !== mime || blob.size !== size || blob.size > maxPhotoBytes)
          throw new ApiError("照片格式或大小与记录不符。", 400);
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((reason: unknown) => {
        if (!signal.aborted) setError(errorMessage(reason));
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [role, path, station.id, taskId, task, photo, mime, size, error]);

  if (error) {
    return (
      <div className="flex min-h-24 flex-col items-center justify-center gap-1 p-2 text-center">
        <p role="alert" className="text-destructive text-xs [overflow-wrap:anywhere]">
          {error}
        </p>
        {"id" in photo && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setUrl(undefined);
              setError("");
            }}
          >
            <RefreshCw />
            重试
          </Button>
        )}
      </div>
    );
  }
  if (!src)
    return (
      <p role="status" className="text-muted-foreground grid h-24 place-items-center text-xs">
        加载照片…
      </p>
    );
  const failed = () => setError("照片无法显示。");
  return (
    <>
      <Dialog>
        <DialogTrigger asChild>
          <button
            type="button"
            className="bg-muted relative block h-24 w-full overflow-hidden rounded-md"
            aria-label={`放大查看 ${photo.name}${position}${source}`}
          >
            <Image unoptimized fill src={src} alt={photo.name} className="object-contain" onError={failed} />
            <Expand className="absolute right-1.5 bottom-1.5 size-5 rounded bg-black/60 p-1 text-white" />
          </button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{photo.name}</DialogTitle>
            <DialogDescription>
              {label}
              {source}
              {position} · 虚构样例 · {Math.ceil(size / 1024)} KiB
            </DialogDescription>
          </DialogHeader>
          {review && taskId ? (
            <ReviewPhoto
              src={src}
              name={photo.name}
              failed={failed}
              source={task && "id" in photo ? { task, photo, station } : undefined}
            />
          ) : (
            <div className="bg-muted relative h-[min(65dvh,42rem)] rounded-lg">
              <Image unoptimized fill src={src} alt={photo.name} className="object-contain" onError={failed} />
            </div>
          )}
          {taskId && "id" in photo && (
            <div className="space-y-1 text-sm">
              <p className="select-all">
                图号 {photo.id} · {photo.mime} · {photo.size} 字节
              </p>
              {photo.sha256 ? (
                <details>
                  <summary className="text-primary w-fit cursor-pointer">SHA-256 已核对</summary>
                  <p className="mt-1 break-all select-all">{photo.sha256}</p>
                </details>
              ) : (
                <p>旧图未留存提交摘要，无法确认与首次提交的字节一致。</p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      {taskId && "id" in photo && (
        <div className="mt-1 space-y-1">
          <p className="text-muted-foreground text-xs">
            {photo.sha256 ? "SHA-256 已核对" : "旧图无提交摘要，仅核对格式和大小"}
          </p>
          <Button size="xs" variant="outline" asChild>
            <a
              href={src}
              download={`电力云平台-巡检原图-${photo.id}.${photo.mime === "image/png" ? "png" : "jpg"}`}
              aria-label={`下载巡检原图 ${photo.name}${position}${source}`}
            >
              <Download />
              下载原图
            </a>
          </Button>
        </div>
      )}
    </>
  );
}

export function PhotoGallery({
  taskId,
  task,
  defectId,
  photos,
  remove,
  disabled,
  origin,
}: Owner & {
  photos: Photo[];
  remove?: (photo: Photo) => void;
  disabled?: boolean;
  origin?: string;
}) {
  const { role, station } = useStation();
  const id = defectId ?? taskId;
  if (
    !id?.trim() ||
    (defectId !== undefined && taskId !== undefined) ||
    (task && (task.stationId !== station.id || task.id !== taskId))
  )
    return (
      <p role="alert" className="text-destructive text-xs">
        照片所属单据无效，请重新加载。
      </p>
    );

  if (!validPhotoGroup(photos))
    return (
      <p role="alert" className="text-destructive text-xs">
        照片资料缺失或编号重复，请重新核对。
      </p>
    );
  const resource = defectId ? `defects/${encodeURIComponent(id)}/photos` : `evidence/${encodeURIComponent(id)}`;
  const basePath = stationPath(station.id, resource);
  const label = defectId ? "缺陷照片" : "巡检照片";
  const repeated = repeatedPhotoNames(photos);
  const source = origin ? ` · ${origin}` : "";

  // 切换角色、站点或单据时一并卸载大图和缩略图，即使新旧照片编号相同。
  return (
    <ul key={`${role}:${basePath}:${source}`} className="flex flex-wrap gap-2">
      {photos.map((photo, index) => (
        <li
          key={
            "id" in photo
              ? JSON.stringify([photo.id, photo.mime, photo.size, photo.sha256, photo.name])
              : `new:${photo.name}:${repeated ? index : ""}`
          }
          className="w-40 max-w-full space-y-1 rounded-lg border p-1.5"
        >
          <Preview
            taskId={taskId}
            task={task}
            basePath={basePath}
            label={label}
            source={source}
            photo={photo}
            position={repeated ? ` · 第 ${index + 1} 张，共 ${photos.length} 张` : ""}
          />
          <p className="text-xs wrap-anywhere" title={photo.name}>
            {photo.name}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-muted-foreground text-xs">
              {repeated && `${index + 1} / ${photos.length} · `}
              {remove && ("id" in photo ? "沿用 · " : "新图 · ")}
              {Math.ceil(photo.size / 1024)} KiB
            </span>
            {remove && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={disabled}
                aria-label={`移除 ${photo.name}${repeated ? ` · 第 ${index + 1} 张` : ""}`}
                onClick={() => remove(photo)}
              >
                <X />
                移除
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
