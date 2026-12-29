import { useRef, useState } from "react";

import Image from "next/image";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { PreviewDialog } from "../_components/preview-dialog";
import type { Supplement } from "./assessments";

export function Attachment({ image, item }: { image?: Supplement["attachment"]; item: string }) {
  const [view, setView] = useState(false);
  if (!image) return <>未提供</>;
  if (!/^data:image\/(png|jpeg);base64,/.test(image.dataUrl)) return <>无法预览</>;
  const title = `${item} · ${image.name}`;
  return (
    <>
      <button
        type="button"
        className="cursor-zoom-in rounded border p-0.5 focus-visible:outline-2"
        aria-label={`预览 ${title}`}
        title={title}
        onClick={() => setView(true)}
      >
        <Image
          unoptimized
          width={48}
          height={48}
          className="size-12 object-contain"
          src={image.dataUrl}
          alt={image.name}
        />
      </button>
      {view && (
        <PreviewDialog title={title} onClose={() => setView(false)}>
          <Image
            unoptimized
            width={960}
            height={720}
            className="mx-auto h-auto w-auto max-w-full"
            src={image.dataUrl}
            alt={title}
          />
        </PreviewDialog>
      )}
    </>
  );
}

export function SupplementFields({
  value,
  change,
  disabled,
  lock,
}: {
  value: Supplement;
  change: (next: Supplement) => void;
  disabled: boolean;
  lock: (locked: boolean) => void;
}) {
  const [issue, setIssue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  function report(message: string) {
    setIssue(message);
    input.current?.setCustomValidity(message);
  }
  function select(file?: File) {
    report("");
    if (!file) {
      change({ ...value, attachment: undefined });
      return;
    }
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 32 * 1024 || file.name.length > 128) {
      report("请选择不超过 32 KiB 的 PNG 或 JPEG，文件名最多 128 字符。");
      if (input.current) input.current.value = "";
      return;
    }
    lock(true);
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string")
        change({ ...value, attachment: { name: file.name, dataUrl: reader.result } });
      else report("图片读取失败，请重新选择。");
      lock(false);
    };
    reader.readAsDataURL(file);
  }
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2">
      <legend className="px-1 text-sm">明细补充（选填）</legend>
      <div className="space-y-2">
        <Label htmlFor="assessment-price">单价（元）</Label>
        <Input
          id="assessment-price"
          inputMode="decimal"
          value={value.unitPrice ?? ""}
          pattern="(0|[1-9][0-9]{0,8})([.][0-9]{1,4})?"
          title="非负单价，整数部分最多九位，小数部分最多四位"
          placeholder="独立登记，不参与金额计算"
          onChange={(e) => change({ ...value, unitPrice: e.target.value || undefined })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="assessment-remark">备注</Label>
        <Textarea
          id="assessment-remark"
          maxLength={1000}
          value={value.remark ?? ""}
          onChange={(e) => change({ ...value, remark: e.target.value || undefined })}
        />
      </div>
      <div className="min-w-0 space-y-2 sm:col-span-2">
        <Label htmlFor="assessment-image">附件 · 仅限虚构图片（PNG / JPEG，最多 32 KiB）</Label>
        {value.attachment ? (
          <div className="flex items-center gap-2">
            <Attachment image={value.attachment} item="登记附图" />
            <Button type="button" variant="outline" size="sm" onClick={() => select()}>
              取消选择
            </Button>
          </div>
        ) : (
          <Input
            ref={input}
            id="assessment-image"
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => select(e.target.files?.[0])}
          />
        )}
        {issue && (
          <div>
            <p role="alert" className="text-destructive text-sm">
              {issue}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                if (input.current) input.current.value = "";
                select();
              }}
            >
              不附图
            </Button>
          </div>
        )}
      </div>
    </fieldset>
  );
}
