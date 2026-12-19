import { useEffect, useMemo, useState } from "react";

import Image from "next/image";

import { Crosshair } from "lucide-react";

import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";

import { Pending } from "../../_components/state";
import { move, objectUrls, originals, position } from "./photos";
import {
  type Case,
  channelName,
  channels,
  conclusion,
  isBatch,
  isMark,
  type Overview,
  type Point,
  type Scope,
  taskName,
} from "./records";

export function useOriginals(scope: Scope, row?: Case) {
  const [retry, setRetry] = useState(0);
  const { role, stationId, actorId } = scope;
  const key = useMemo(() => ({ role, stationId, actorId, row, retry }), [role, stationId, actorId, row, retry]);
  const [result, setResult] = useState<{ key: typeof key; urls?: Map<string, string>; error?: string } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!key.row) return;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    void originals(key, key.row, signal)
      .then((blobs) => {
        if (!signal.aborted) setResult({ key, urls: objectUrls(blobs, signal) });
      })
      .catch((error) => {
        if (!signal.aborted) setResult({ key, error: errorMessage(error) });
      });
    return () => ctrl.abort();
  }, [key]);
  const current = result?.key === key ? result : undefined;
  return {
    urls: current?.urls,
    error: current?.error,
    reload: () => {
      setResult(undefined);
      setRetry((n) => n + 1);
    },
  };
}

type Locate = { point?: Point; change?: (point: Point) => void };
export function Target({ url, label, point, change }: { url: string; label: string } & Locate) {
  const content = (
    <>
      <Image
        unoptimized
        src={url}
        alt={label}
        width={720}
        height={420}
        className="block h-auto w-full"
        draggable={false}
      />
      {point && (
        <Crosshair
          aria-hidden
          className="pointer-events-none absolute size-6 -translate-1/2 text-white drop-shadow-[0_0_2px_black]"
          strokeWidth={2.5}
          style={{ left: `${point.x / 10}%`, top: `${point.y / 10}%` }}
        />
      )}
    </>
  );
  const frame = "relative block w-full overflow-hidden rounded-md";
  if (!change) return <div className={frame}>{content}</div>;
  const start = point ?? { x: 500, y: 500 };
  return (
    <button
      type="button"
      className={`${frame} focus-visible:ring-ring cursor-crosshair focus-visible:ring-2`}
      aria-label={`${label}定位，方向键微调${point ? `，当前横 ${point.x} 纵 ${point.y}` : "，回车选中中心"}`}
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        if (e.detail === 0) change(start);
        else if (box.width && box.height) change(position(e.clientX, e.clientY, box));
      }}
      onKeyDown={(e) => {
        const next = move(start, e.key, e.shiftKey ? 10 : 1);
        if (next) {
          e.preventDefault();
          change(next);
        }
      }}
    >
      {content}
    </button>
  );
}

export function Gallery({
  row,
  data,
  images,
  point,
  change,
}: { row: Case; data: Overview; images: ReturnType<typeof useOriginals> } & Locate) {
  if (!images.urls) return <Pending {...images} />;
  const marks = row.history.filter(isMark);
  const batches = row.history.filter(isBatch);
  return (
    <div className="grid min-w-0 gap-4">
      {batches.map((batch, index) => {
        const first = batch.action === "capture";
        const label = first ? "首批" : "复检批";
        const saved = marks.filter((m) => m.action === (first ? "interpret" : "compare")).at(-1);
        const editing = index === batches.length - 1 && !!change;
        const pin = editing ? point : saved;
        return (
          <section key={batch.version} className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <h3 className="font-medium">
                {label} · {taskName(data, batch.taskId)}
              </h3>
              <span className="text-muted-foreground text-xs">
                V{batch.version} · {batch.at.slice(0, 19).replace("T", " ")}
              </span>
            </div>
            <div className="grid items-start gap-3 @lg:grid-cols-2">
              {channels.map((key) => {
                const file = batch[key];
                const url = images.urls?.get(file.id);
                return (
                  <figure key={file.id} className="min-w-0 space-y-1">
                    {url && (
                      <Target
                        url={url}
                        label={label + channelName[key]}
                        point={pin}
                        change={editing ? change : undefined}
                      />
                    )}
                    <figcaption className="flex flex-wrap items-center justify-between gap-1 text-xs">
                      <span>
                        {channelName[key]} · {file.name}
                      </span>
                      {url && (
                        <Button asChild size="sm" variant="link" className="h-auto p-0">
                          <a
                            href={url}
                            download={`电力云平台-虚构影像-${file.id}.${file.mime === "image/png" ? "png" : "jpg"}`}
                          >
                            下载原图
                          </a>
                        </Button>
                      )}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
            {saved && (
              <p className="bg-muted/50 rounded-md p-2 text-xs">
                V{saved.version} · {conclusion(saved)}（{saved.x}, {saved.y}）
                {saved.categoryName && ` · ${saved.categoryName} V${saved.categoryVersion}`} · {saved.note}
              </p>
            )}
            {editing && (
              <p className="text-muted-foreground text-xs" aria-live="polite">
                {pin ? `当前标记（${pin.x}, ${pin.y}）` : "请在任一图中选点"} · 同批双图同步。方向键微调，按住 Shift
                每次移动 10。左上为 (0, 0)，右下为 (1000, 1000)。
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
