import { type PointerEvent, type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";

import { ImagePlus } from "lucide-react";

import { Button } from "@/components/ui/button";

const formats = "image/png,image/jpeg";
const limitMiB = 8;

export async function matchesMapHeader(file: Blob) {
  if (!file.size || file.size > limitMiB * 1024 * 1024 || !formats.split(",").includes(file.type)) return false;
  const signature = file.type === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  const header = new Uint8Array(await file.slice(0, signature.length).arrayBuffer());
  return signature.every((byte, i) => header[i] === byte);
}

// 每份预览只属于当前图面，不随位置表单提交。
export function useLocalMap() {
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState("");
  const reset = useCallback(() => {
    setFile(undefined);
    setUrl(undefined);
    setError("");
  }, []);

  useEffect(() => {
    if (!file) return;
    let src: string | undefined;
    let disposed = false;
    async function load(image: File) {
      if (!(await matchesMapHeader(image))) throw new Error();
      if (disposed) return;
      src = URL.createObjectURL(image);
      const preview = new Image();
      preview.src = src;
      await preview.decode();
      if (!disposed) setUrl(src);
    }
    void load(file).catch(() => {
      if (disposed) return;
      reset();
      setError("无法显示，请核对图片格式和大小后重选。");
    });
    return () => {
      disposed = true;
      if (src) URL.revokeObjectURL(src);
    };
  }, [file, reset]);

  const picker = (
    <div className="flex min-w-0 flex-wrap items-center gap-2 wrap-anywhere text-[length:var(--work-label)]">
      <input
        ref={input}
        hidden
        type="file"
        accept={formats}
        aria-label="本机虚构演示底图"
        onChange={(event) => {
          const next = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!next) return;
          reset();
          setFile(next);
        }}
      />
      <Button type="button" size="sm" variant="outline" aria-describedby={hint} onClick={() => input.current?.click()}>
        <ImagePlus />
        {file ? "更换底图" : "选择本机底图"}
      </Button>
      {file && (
        <Button type="button" size="sm" variant="outline" onClick={reset}>
          恢复默认图层
        </Button>
      )}
      <span id={hint}>虚构 PNG / JPEG ≤ {limitMiB} MiB · 仅本机预览，不上传或保存</span>
      {(error || (file && !url)) && (
        <span role="status" className={error ? "text-destructive" : undefined}>
          {error || "正在读取底图…"}
        </span>
      )}
    </div>
  );
  return { url, picker, reset, active: Boolean(file) };
}

export function useMapPan(viewport: RefObject<HTMLElement | null>, enabled: boolean) {
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const dragged = useRef<boolean>(false);
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    dragged.current = false;
    const box = viewport.current;
    if (!enabled || !box || !event.isPrimary || event.button !== 0) return;
    drag.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: box.scrollLeft,
      top: box.scrollTop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const box = viewport.current;
    const start = drag.current;
    if (!box || !start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragged.current && Math.hypot(dx, dy) < 5) return;
    dragged.current = true;
    box.scrollLeft = start.left - dx;
    box.scrollTop = start.top - dy;
  }
  function onLostPointerCapture() {
    drag.current = null;
  }
  return { dragged, events: { onPointerDown, onPointerMove, onLostPointerCapture } };
}
