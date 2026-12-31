import { useLayoutEffect, useRef, useState } from "react";

import Image from "next/image";

import { LoaderCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api";
import type { Role } from "@/lib/power";

import type { ProductionTask } from "./production";
import { type ProductionPhoto, readProductionPhoto, validPhotoGroup } from "./production-photos";

type PhotoOptions = {
  task: ProductionTask;
  stationId: string;
  role: Role;
  unavailable: boolean;
  disabled: boolean;
  block: (key: string, blocked: boolean) => void;
};

export function PhotoToggle({
  name,
  busy,
  disabled,
  expanded,
  issue,
  open,
}: {
  name: string;
  busy: boolean;
  disabled: boolean;
  expanded: boolean;
  issue: string;
  open: () => void;
}) {
  let label = "核对并查看原图";
  if (expanded) label = "收起原图";
  else if (busy) label = "正在核对";
  else if (issue) label = "重新核对";
  // 核对期间保留原按钮的键盘焦点。工单本身不可操作时仍原生禁用。
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={disabled}
      aria-disabled={busy || disabled}
      aria-busy={busy}
      aria-expanded={expanded}
      aria-label={`${label} · ${name}`}
      onClick={busy ? undefined : open}
    >
      {busy && <LoaderCircle className="motion-safe:animate-spin" />}
      {label}
    </Button>
  );
}

function Original({
  photo,
  position,
  version,
  reused,
  task,
  stationId,
  role,
  disabled,
  unavailable,
  block,
}: PhotoOptions & { photo: ProductionPhoto; position: number; version: number; reused: boolean }) {
  const [original, setOriginal] = useState<Blob>();
  const [url, setUrl] = useState<string>();
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const key = `V${version} 第 ${position} 张`;
  useLayoutEffect(() => () => active.current?.abort(), []);
  useLayoutEffect(() => {
    if (!original) return;
    const src = URL.createObjectURL(original);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [original]);
  useLayoutEffect(() => {
    const region = preview.current;
    if ((url || issue) && region?.contains(region.ownerDocument.activeElement)) {
      region.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [url, issue]);

  function failed(message: string) {
    setOriginal(undefined);
    setUrl(undefined);
    setIssue(message);
    block(key, true);
  }
  async function open() {
    if (active.current || disabled || unavailable) return;
    if (url) {
      setOriginal(undefined);
      setUrl(undefined);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    block(key, true);
    setBusy(true);
    setIssue("");
    try {
      const file = await readProductionPhoto(controller.signal, role, stationId, task, version, position);
      if (controller.signal.aborted) return;
      setOriginal(file);
      block(key, false);
    } catch (error) {
      if (!controller.signal.aborted) failed(errorMessage(error));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const source = reused ? "沿用上次提交" : "本次新增";
  return (
    <li className="min-w-0 space-y-2 border-b py-3 wrap-anywhere last:border-b-0">
      <p className="font-medium whitespace-pre-wrap">
        第 {position} 张 · {photo.name}
      </p>
      <p className="text-muted-foreground text-sm tabular-nums">
        {unavailable ? "原件待核实" : source} · {photo.mime === "image/png" ? "PNG" : "JPEG"} ·{" "}
        {photo.size.toLocaleString("zh-CN")} 字节
      </p>
      <details>
        <summary className="cursor-pointer text-sm">图号与原件摘要</summary>
        <dl className="text-muted-foreground mt-2 grid min-w-0 gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt>图号</dt>
          <dd className="font-mono break-all select-all">{photo.id}</dd>
          <dt>SHA-256</dt>
          <dd className="font-mono break-all select-all">{photo.sha256}</dd>
        </dl>
      </details>
      <div ref={preview} className="space-y-2 empty:hidden">
        {!unavailable && (
          <div className="flex flex-wrap items-center gap-2">
            <PhotoToggle
              name={`${key} · ${photo.name}`}
              busy={busy}
              disabled={disabled}
              expanded={!!url}
              issue={issue}
              open={open}
            />
            {url && (
              <Button size="sm" variant="ghost" asChild>
                <a
                  href={url}
                  download={`电力云平台-生产原图-${photo.id}.${photo.mime === "image/png" ? "png" : "jpg"}`}
                  aria-label={`下载已核对原图 · ${key}`}
                >
                  下载原图
                </a>
              </Button>
            )}
          </div>
        )}
        {issue && (
          <p className="text-destructive text-sm" role="alert">
            {key} 原图未通过核对。{issue}
          </p>
        )}
        {url && (
          <div className="space-y-1.5">
            <p role="status" className="text-muted-foreground text-sm">
              类型、字节数和 SHA-256 摘要已核对
            </p>
            <Image
              unoptimized
              src={url}
              width={800}
              height={520}
              className="bg-muted/40 max-h-[50dvh] w-full rounded-md border object-contain"
              alt={`${key} · ${photo.name}`}
              onError={() => failed("原图无法显示，请重新核对。")}
            />
          </div>
        )}
      </div>
    </li>
  );
}

export function SubmissionPhotos({
  version,
  round,
  previous,
  ...options
}: PhotoOptions & {
  version: number;
  round: number;
  previous?: ProductionPhoto[];
}) {
  const photos = options.task.history[version - 1].photos;
  const heading = `第 ${round} 次提交`;
  if (photos === undefined)
    return (
      <p className="text-muted-foreground text-sm">
        {heading} · {options.unavailable ? "本次无可核实的附图记录" : "未附图"}
      </p>
    );
  if (!validPhotoGroup(photos)) return <p className="text-destructive text-sm">{heading} · 附图记录有误，无法核对。</p>;
  return (
    <div className="min-w-0 space-y-2 pt-1">
      <p className="text-sm font-medium">
        {heading} · 附图 {photos.length} 张 · 虚构样例
      </p>
      <ol className="min-w-0 space-y-2">
        {photos.map((photo, index) => (
          <Original
            {...options}
            key={photo.id}
            version={version}
            position={index + 1}
            photo={photo}
            reused={!options.unavailable && !!previous?.some((p) => p.id === photo.id)}
          />
        ))}
      </ol>
    </div>
  );
}
