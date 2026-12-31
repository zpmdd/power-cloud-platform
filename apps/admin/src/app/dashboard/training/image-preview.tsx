import { type ReactNode, useMemo, useState } from "react";

import Image from "next/image";

import { RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";

import { Button } from "@/components/ui/button";

import { PreviewDialog } from "../_components/preview-dialog";

type Size = { width: number; height: number };

export function previewSize(image: Size, viewport: Size, turns: number, zoom: number) {
  const sideways = turns % 2 !== 0;
  const width = sideways ? image.height : image.width;
  const height = sideways ? image.width : image.height;
  const scale = Math.min(viewport.width / width, viewport.height / height) * zoom;
  return {
    frame: { width: width * scale, height: height * scale },
    image: { width: image.width * scale, height: image.height * scale },
  };
}

// 弹窗通过 Portal 稍后挂载，跟随实际视口节点注册和清理监听。
export function createPreviewViewportRef(onSize: (size: Size) => void) {
  return (node: HTMLElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => onSize(entry.contentRect));
    observer.observe(node);
    return () => observer.disconnect();
  };
}

export function ImagePreview({
  src,
  name,
  alt = name,
  download,
  close,
}: {
  src: string;
  name: string;
  alt?: string;
  download: ReactNode;
  close: () => void;
}) {
  const [bounds, setBounds] = useState<Size | null>(null);
  const viewport = useMemo(() => createPreviewViewportRef(setBounds), []);
  const [natural, setNatural] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [turns, setTurns] = useState(0);
  const [zoom, setZoom] = useState(100);
  const sizes = bounds && natural ? previewSize(natural, bounds, turns, zoom / 100) : null;
  return (
    <PreviewDialog title={name} onClose={close} actions={download}>
      <div className="flex h-full min-h-0 flex-col">
        <section
          ref={viewport}
          aria-label="图片预览"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: 图片放大后可用键盘滚动。
          tabIndex={0}
          className="focus-visible:outline-ring relative min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2"
        >
          {failed ? (
            <p role="alert" className="text-destructive p-4">
              浏览器无法显示此图片，请核对原件。
            </p>
          ) : (
            <div className="flex min-h-full min-w-full">
              {!sizes && (
                <p className="absolute p-4" role="status">
                  正在加载图片…
                </p>
              )}
              <div className="relative m-auto shrink-0 overflow-hidden" style={sizes?.frame}>
                <Image
                  unoptimized
                  loading="eager"
                  src={src}
                  alt={alt}
                  width={840}
                  height={560}
                  className="absolute top-1/2 left-1/2 max-w-none"
                  style={{ ...sizes?.image, transform: `translate(-50%, -50%) rotate(${turns * 90}deg)` }}
                  onLoad={({ currentTarget }) =>
                    setNatural({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
                  }
                  onError={() => setFailed(true)}
                />
              </div>
            </div>
          )}
        </section>
        <div className="bg-popover flex flex-wrap items-center justify-center gap-1 border-t p-2">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="缩小"
            title="缩小"
            disabled={!sizes || zoom <= 25}
            onClick={() => setZoom(zoom - 25)}
          >
            <ZoomOut />
          </Button>
          <span className="min-w-12 text-center text-sm tabular-nums" aria-live="polite">
            {zoom}%
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="放大"
            title="放大"
            disabled={!sizes || zoom >= 400}
            onClick={() => setZoom(zoom + 25)}
          >
            <ZoomIn />
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!sizes}
            onClick={() => {
              setZoom(100);
              setTurns(0);
            }}
          >
            还原
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="逆时针旋转 90 度"
            title="逆时针旋转 90 度"
            disabled={!sizes}
            onClick={() => setTurns(turns - 1)}
          >
            <RotateCcw />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="顺时针旋转 90 度"
            title="顺时针旋转 90 度"
            disabled={!sizes}
            onClick={() => setTurns(turns + 1)}
          >
            <RotateCw />
          </Button>
        </div>
      </div>
    </PreviewDialog>
  );
}
