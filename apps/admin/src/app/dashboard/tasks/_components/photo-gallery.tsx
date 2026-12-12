import { useEffect, useState } from "react";

import Image from "next/image";

import { Expand, RefreshCw, X } from "lucide-react";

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
import type { Role } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { repeatedPhotoNames, validPhotoGroup } from "./photo-checks";
import { maxPhotoBytes, type Photo, supportedImage } from "./photo-files";

type Owner = { taskId: string; defectId?: never } | { defectId: string; taskId?: never };

function Preview({
  role,
  basePath,
  label,
  photo,
  position,
  source,
}: {
  role: Role;
  basePath: string;
  label: string;
  photo: Photo;
  position: string;
  source: string;
}) {
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState("");
  const src = "id" in photo ? url : photo.dataUrl;
  const path = "id" in photo ? `${basePath}/${encodeURIComponent(photo.id)}` : undefined;
  const mime = "id" in photo ? photo.mime : undefined;
  const size = photo.size;

  useEffect(() => {
    if (!path || error) return;
    const controller = new AbortController();
    const { signal } = controller;
    let objectUrl: string | undefined;
    void fetchFile(role, path, signal)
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
  }, [role, path, mime, size, error]);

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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader className="min-w-0 pr-7">
          <DialogTitle className="leading-normal [overflow-wrap:anywhere]">{photo.name}</DialogTitle>
          <DialogDescription>
            {label}
            {source}
            {position} · 虚构样例 · {Math.ceil(size / 1024)} KiB
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted relative h-[min(65dvh,42rem)] rounded-lg">
          <Image unoptimized fill src={src} alt={photo.name} className="object-contain" onError={failed} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function PhotoGallery({
  taskId,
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
  if (!id?.trim() || (defectId !== undefined && taskId !== undefined))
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
          key={"id" in photo ? `stored:${photo.id}` : `new:${photo.name}:${repeated ? index : ""}`}
          className="w-40 max-w-full space-y-1 rounded-lg border p-1.5"
        >
          <Preview
            role={role}
            basePath={basePath}
            label={label}
            source={source}
            photo={photo}
            position={repeated ? ` · 第 ${index + 1} 张，共 ${photos.length} 张` : ""}
          />
          <p className="truncate text-xs" title={photo.name}>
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
