import { useLayoutEffect, useRef, useState } from "react";

import Image from "next/image";

import { ImagePlus, Images } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { PhotoRef } from "@/lib/power";

import { maxPhotoBytes, maxPhotos, preparePhoto, supportedImage } from "../tasks/_components/photo-files";
import { PhotoGallery } from "../tasks/_components/photo-gallery";
import { resumeTaskFocus } from "../tasks/_components/task-focus";

export type StepImage = { name: string; dataUrl: string };
export type StoredStepImage = { id: string; name: string; mime: string; size: number };

const maxName = 128;

function validName(name: string) {
  return (
    typeof name === "string" &&
    name.trim().length > 0 &&
    Array.from(name.trim()).length <= maxName &&
    !/[\\/]/.test(name)
  );
}

function SelectedPhoto({ photo, remove, disabled }: { photo: StepImage; remove: () => void; disabled: boolean }) {
  const [failed, setFailed] = useState<StepImage>();
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-lg border p-2">
      {failed === photo ? (
        <span
          role="alert"
          className="text-destructive min-w-0 flex-1 [overflow-wrap:anywhere] text-[length:var(--work-note)]"
        >
          {photo.name} 无法预览，请移除后重选。
        </span>
      ) : (
        <>
          <Image
            unoptimized
            width={64}
            height={48}
            src={photo.dataUrl}
            alt={photo.name}
            className="bg-muted h-12 w-16 shrink-0 rounded object-contain"
            onError={() => setFailed(photo)}
          />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-[length:var(--work-note)]">{photo.name}</span>
        </>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={`移除 ${photo.name}`}
        disabled={disabled}
        onClick={remove}
      >
        移除
      </Button>
    </li>
  );
}

export function resumePhotoFocus(picker: HTMLElement) {
  // 每次增删后需要重新确认，满额时只剩照片行的移除按钮。
  const confirm = picker.querySelector<HTMLInputElement>('input[type="checkbox"]');
  resumeTaskFocus(confirm ?? picker.querySelector<HTMLButtonElement>("li:last-child button"));
}

export function DefectPhotoPicker({
  photos,
  onChange,
  disabled,
  onPreparing,
}: {
  photos: StepImage[];
  onChange: (next: StepImage[]) => void;
  disabled: boolean;
  onPreparing: (busy: boolean) => void;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLElement>(null);
  const focusAfterChange = useRef<StepImage[] | null>(null);
  const sequence = useRef(0);
  const active = useRef<{ photos: StepImage[]; release: () => void } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const remaining = maxPhotos - photos.length;
  const blocked = disabled || preparing;

  // A replaced step or a closed form must not receive a late canvas result.
  useLayoutEffect(() => {
    setPreparing(false);
    setConfirmed(false);
    setError("");
    if (disabled) return;
    return () => {
      const pending = active.current;
      if (pending?.photos !== photos) return;
      active.current = null;
      pending.release();
    };
  }, [photos, disabled]);

  // 只接回本选图区发起的变化，切换步骤或清空整单草稿时不定位。
  useLayoutEffect(() => {
    if (focusAfterChange.current !== photos || preparing || confirmed) return;
    focusAfterChange.current = null;
    if (!disabled && picker.current) resumePhotoFocus(picker.current);
  }, [photos, disabled, preparing, confirmed]);

  function changePhotos(next: StepImage[]) {
    focusAfterChange.current = next;
    onChange(next);
  }

  async function add(files: (File | undefined)[]) {
    if (blocked || active.current || !confirmed || !files.length) return;
    if (files.length > remaining) {
      setError(`本步还可添加 ${remaining} 张。本次选择未添加。`);
      return;
    }
    if (files.some((file) => file && !validName(file.name))) {
      setError(`请使用不含路径的文件名，去除首尾空白后须为 1 至 ${maxName} 个字符。本次选择未添加。`);
      return;
    }
    if (files.some((file) => file && !supportedImage(file.type))) {
      setError("仅支持 PNG 和 JPEG 图片。本次选择未添加。");
      return;
    }

    const pending = { photos, release: () => onPreparing(false) };
    active.current = pending;
    setError("");
    setPreparing(true);
    onPreparing(true);
    try {
      const next = [...photos];
      for (const file of files) {
        const prepared = await preparePhoto(++sequence.current, file);
        if (active.current !== pending) return;
        const ext = prepared.dataUrl.startsWith("data:image/png;") ? "png" : "jpg";
        let name = `虚构消缺样例-${sequence.current}.${ext}`;
        while (next.some((photo) => photo.name === name)) name = `虚构消缺样例-${++sequence.current}.${ext}`;
        next.push({ name, dataUrl: prepared.dataUrl });
      }
      changePhotos(next);
    } catch (reason) {
      if (active.current !== pending) return;
      const message = reason instanceof Error && !(reason instanceof DOMException) ? reason.message : "无法读取图片";
      setError(`${message}。本次选择未添加，请重新选择虚构样例。`);
    } finally {
      if (active.current === pending) {
        active.current = null;
        setPreparing(false);
        pending.release();
      }
    }
  }

  return (
    <section ref={picker} className="min-w-0 space-y-2 text-sm" aria-label="本步附图">
      <p role="status" className="text-muted-foreground tabular-nums">
        选填 · {photos.length} / {maxPhotos} 张
        {remaining > 0 && <> · PNG 或 JPEG，本机重命名并压缩至每张 {maxPhotoBytes / 1024} KiB 以内</>}
      </p>
      {photos.length > 0 && (
        <ul className="space-y-1.5">
          {photos.map((photo, index) => (
            <SelectedPhoto
              key={photo.name}
              photo={photo}
              disabled={blocked}
              remove={() => changePhotos(photos.filter((_, i) => i !== index))}
            />
          ))}
        </ul>
      )}
      {remaining > 0 && (
        <>
          <label className="flex cursor-pointer items-start gap-2 leading-relaxed">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-(--series-primary)"
              checked={confirmed}
              disabled={blocked}
              onChange={(event) => {
                setError("");
                setConfirmed(event.target.checked);
              }}
            />
            我确认仅添加虚构样例图片
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={chooser}
              type="file"
              multiple
              accept="image/png,image/jpeg"
              hidden
              disabled={blocked || !confirmed}
              aria-label="选择本地虚构缺陷图片"
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void add(files);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={blocked || !confirmed}
              onClick={() => chooser.current?.click()}
            >
              <ImagePlus />
              选择样例图片
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={blocked || !confirmed}
              onClick={() => void add([undefined])}
            >
              <Images />
              添加虚构示例图
            </Button>
            {preparing && (
              <span role="status" className="text-muted-foreground text-[length:var(--work-note)]">
                正在本机处理图片…
              </span>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive [overflow-wrap:anywhere] text-[length:var(--work-note)]">
          {error}
        </p>
      )}
    </section>
  );
}

function validPhoto(photo: StoredStepImage | null): photo is PhotoRef {
  return (
    photo !== null &&
    typeof photo.id === "string" &&
    /^[\w-]+$/.test(photo.id) &&
    validName(photo.name) &&
    supportedImage(photo.mime) &&
    Number.isSafeInteger(photo.size) &&
    photo.size > 0 &&
    photo.size <= maxPhotoBytes
  );
}

function StepGallery({ defectId, photos, origin }: { defectId: string; photos: PhotoRef[]; origin: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mt-2 min-w-0 space-y-2 text-[length:var(--work-body)]"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="text-primary w-fit cursor-pointer py-1 font-medium">本步附图 · {photos.length} 张</summary>
      {open && <PhotoGallery defectId={defectId} photos={photos} origin={origin} />}
    </details>
  );
}

export function DefectPhotos({
  defectId,
  origin,
  photos = [],
  inline = false,
}: {
  defectId: string;
  origin: string;
  photos: StoredStepImage[];
  inline?: boolean;
}) {
  if (Array.isArray(photos) && !photos.length) return null;
  if (
    !defectId.trim() ||
    !Array.isArray(photos) ||
    photos.length > maxPhotos ||
    !photos.every(validPhoto) ||
    new Set(photos.map((photo) => photo.id)).size !== photos.length
  ) {
    return (
      <p role="alert" className="text-destructive mt-2 text-[length:var(--work-note)]">
        本步附图信息异常，无法预览，请刷新工单。
      </p>
    );
  }
  if (inline) return <PhotoGallery defectId={defectId} photos={photos} origin={origin} />;
  return (
    <StepGallery
      key={JSON.stringify([defectId, photos.map((photo) => photo.id)])}
      defectId={defectId}
      origin={origin}
      photos={photos}
    />
  );
}
