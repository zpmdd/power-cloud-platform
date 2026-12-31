import { useEffect, useRef, useState } from "react";

import { ImagePlus, Images } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Task } from "@/lib/power";

import { useDiscardChanges } from "../../_components/discard-changes";
import { inspectionLabel } from "./inspection-items";
import { latestRecord } from "./inspection-record";
import { latestPhotos } from "./photo-checks";
import { maxPhotos, type Photo, preparePhoto } from "./photo-files";
import { PhotoGallery } from "./photo-gallery";
import { resumeTaskFocus } from "./task-focus";

export type PhotoSelection = {
  photos: Photo[];
  photoItems: (string | null)[];
  confirmed: boolean;
  preparing: boolean;
  sequence: number;
};

export function initialPhotos(task: Task): PhotoSelection {
  const photos = task.status === "returned" ? latestPhotos(task) : [];
  const links = latestRecord(task)?.photoItems;
  return {
    photos,
    photoItems: photos.map((_, index) => (links?.length === photos.length ? links[index] : null)),
    confirmed: false,
    preparing: false,
    sequence: (task.version - 1) * maxPhotos,
  };
}

export function PhotoPicker({
  task,
  selection,
  update,
  disabled,
}: {
  task: Task;
  selection: PhotoSelection;
  update: (selection: PhotoSelection) => void;
  disabled: boolean;
}) {
  const { photos, photoItems, confirmed, preparing } = selection;
  const chooser = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLInputElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  const sequence = useRef(selection.sequence);
  const attempt = useRef(0);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    preparing,
    "只放弃本次添加的照片，保留之前选好的照片和已填写的内容。提交前请重新确认保留的照片。",
  );
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );
  const [error, setError] = useState("");
  const full = photos.length >= maxPhotos;

  useEffect(() => {
    if (preparing || !returnTo.current) return;
    const target = photos.length >= maxPhotos ? confirmation.current : returnTo.current;
    returnTo.current = null;
    resumeTaskFocus(target);
  }, [preparing, photos.length]);

  function replace(next: Photo[]) {
    setError("");
    const links = next.map((photo) => photoItems[photos.indexOf(photo)] ?? null);
    update({ photos: next, photoItems: links, confirmed: false, preparing: false, sequence: sequence.current });
  }

  async function add(files: (File | undefined)[], trigger: HTMLButtonElement | null) {
    if (disabled || preparing || !files.length) return;
    if (photos.length + files.length > maxPhotos) {
      setError(`每次最多提交 ${maxPhotos} 张，还可添加 ${maxPhotos - photos.length} 张。本次选择未添加。`);
      return;
    }
    setError("");
    const current = ++attempt.current;
    returnTo.current = trigger;
    update({ ...selection, preparing: true });
    const next = [...photos];
    try {
      for (const file of files) {
        sequence.current += 1;
        next.push(await preparePhoto(sequence.current, file));
        if (current !== attempt.current) return;
      }
      replace(next);
    } catch (reason) {
      if (current !== attempt.current) return;
      const message = reason instanceof Error && !(reason instanceof DOMException) ? reason.message : "无法处理图片";
      setError(`${message}。本次选择未添加，请重新选择虚构样例。`);
      update(selection);
    }
  }

  return (
    <section className="space-y-2.5" aria-label="巡检照片">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-medium">巡检照片</h3>
        <span className="text-muted-foreground text-xs tabular-nums">
          选填 · {photos.length} / {maxPhotos} 张
        </span>
      </div>
      <p className="text-sm leading-relaxed">
        仅限虚构 PNG、JPEG，禁止使用现场照片。本机重命名并压缩至每张 512 KiB 以内。
        {task.status === "returned" && !!latestPhotos(task).length && "移除不删除历史原图。"}
      </p>
      {photos.some((photo) => "id" in photo && !photo.sha256) && (
        <p className="text-sm leading-relaxed">
          旧图未留存提交摘要。重提会按编号读取并核对格式、大小和本页已读内容，无法确认与首次提交的字节一致。
        </p>
      )}
      {photos.length > 0 && (
        <PhotoGallery
          taskId={task.id}
          task={task}
          origin={task.status === "returned" ? "本次重提选图" : "本次填报选图"}
          photos={photos}
          disabled={disabled || preparing}
          remove={(photo) => {
            returnTo.current = chooseButton.current;
            replace(photos.filter((item) => item !== photo));
          }}
        />
      )}
      {!!task.inspectionItems?.length &&
        photos.map((photo, index) => (
          <label key={"id" in photo ? photo.id : photo.name} className="grid min-w-0 gap-1 text-sm wrap-anywhere">
            第 {index + 1} 张 · {photo.name} · 对应巡视项目
            <select
              className="bg-background max-w-full min-w-0 rounded-md border p-2"
              disabled={disabled || preparing}
              value={photoItems[index] ?? ""}
              onChange={(event) => {
                const links = [...photoItems];
                links[index] = event.currentTarget.value || null;
                update({ ...selection, photoItems: links, confirmed: false });
              }}
            >
              <option value="">整次巡检</option>
              {task.inspectionItems?.map((item, i) => (
                <option key={item.id} value={item.id}>
                  {i + 1}. {item.standardName} · {inspectionLabel(item)}
                </option>
              ))}
            </select>
          </label>
        ))}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={chooser}
          type="file"
          hidden
          multiple
          accept="image/png,image/jpeg"
          aria-label="选择本地虚构样例照片"
          disabled={disabled || preparing || full}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void add(files, chooseButton.current);
          }}
        />
        <Button
          ref={chooseButton}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || preparing || full}
          onClick={() => chooser.current?.click()}
        >
          <ImagePlus />
          选择样例照片
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || preparing || full}
          onClick={(event) => void add([undefined], event.currentTarget)}
        >
          <Images />
          添加虚构示例图
        </Button>
        {preparing && (
          <>
            <span role="status" className="text-muted-foreground text-xs">
              正在本机处理图片…完成后可切换任务。
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                confirmDiscard(() => {
                  attempt.current++;
                  setError("");
                  update({ ...selection, preparing: false, confirmed: false });
                })
              }
            >
              取消本次添加
            </Button>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {photos.length > 0 && (
        <label className="flex cursor-pointer items-start gap-2 text-sm leading-relaxed">
          <input
            ref={confirmation}
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-(--series-primary)"
            checked={confirmed}
            disabled={disabled || preparing}
            onChange={(event) => update({ ...selection, confirmed: event.target.checked })}
          />
          我确认本次提交的照片均为虚构样例
        </label>
      )}
      {discardDialog}
    </section>
  );
}
