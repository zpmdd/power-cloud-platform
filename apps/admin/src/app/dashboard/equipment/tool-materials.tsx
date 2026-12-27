import { useState } from "react";

import Image from "next/image";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api";

import { PreviewDialog } from "../_components/preview-dialog";
import type { ToolDetail } from "./records";

const accept = "image/png,image/jpeg";

function ReportInput({ required = false }: { required?: boolean }) {
  return (
    <>
      <Label htmlFor="inspectionReport">
        {required ? "本次校验报告或合格证（必填，一张）" : "追加校验报告或合格证（选填，一张）"}
      </Label>
      <Input id="inspectionReport" name="inspectionReport" type="file" accept={accept} required={required} />
    </>
  );
}

export function MaterialInputs() {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label htmlFor="toolImages">追加工器具图片（选填，至多两张）</Label>
      <Input id="toolImages" name="toolImages" type="file" accept={accept} multiple />
      <ReportInput />
      <p className="text-muted-foreground text-xs leading-relaxed">
        仅限虚构 PNG 或 JPEG 原图，每次合计至多 40
        KiB。图片随版本保留。附报告时请核对上方校验日期和周期，保存后将新增一条检验记录。
      </p>
    </div>
  );
}

export function InspectionEditor({ tool }: { tool: ToolDetail }) {
  return (
    <>
      <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm wrap-anywhere">
        <p>
          {tool.project} · {tool.name} · 编号 {tool.code} · V{tool.version}
        </p>
        <p>
          检验周期 {tool.cycleMonths} 个月 · 上次校验 {tool.lastCheckDate ?? "未登记"}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="lastCheckDate">本次校验日期（必填）</Label>
        <Input id="lastCheckDate" name="lastCheckDate" type="date" min="1000-01-01" required />
        <ReportInput required />
        <p className="text-muted-foreground text-xs leading-relaxed">
          只选本次凭据的虚构 PNG 或 JPEG 原图，最多 40 KiB。保存后按原周期计算下次日期，保留历版材料和台账状态。
        </p>
      </div>
      <ToolMaterials tool={tool} reportsOnly />
    </>
  );
}

async function readImage(file: File) {
  if (!file.size || !["image/png", "image/jpeg"].includes(file.type))
    throw new ApiError("请选择非空的 PNG 或 JPEG 图片。", 400);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return `data:${file.type};base64,${btoa(String.fromCharCode(...bytes))}`;
  } catch {
    throw new ApiError("无法读取图片，请重新选择。", 400);
  }
}

export async function readMaterials(form: FormData, inspection = false) {
  const images = form.getAll("toolImages").filter((file): file is File => file instanceof File && !!file.name);
  const file = form.get("inspectionReport");
  const report = file instanceof File && file.name ? file : undefined;
  if (
    inspection &&
    (!report ||
      form.getAll("inspectionReport").length !== 1 ||
      form.getAll("lastCheckDate").length !== 1 ||
      Array.from(form.keys()).some((key) => key !== "lastCheckDate" && key !== "inspectionReport"))
  ) {
    throw new ApiError("登记检验仅需本次校验日期和一张对应的校验报告或合格证。", 400);
  }
  form.delete("toolImages");
  form.delete("inspectionReport");
  if (images.length > 2) throw new ApiError("每次可追加至多两张工器具图片。", 400);
  if (report && !form.get("lastCheckDate")) throw new ApiError("请填写报告或合格证对应的校验日期。", 400);
  if (images.reduce((sum, image) => sum + image.size, report?.size ?? 0) > 40 * 1024)
    throw new ApiError("每次追加的图片合计不能超过 40 KiB。", 400);
  return {
    ...(images.length && { toolImages: await Promise.all(images.map(readImage)) }),
    ...(report && { inspectionReport: await readImage(report) }),
  };
}

export function ToolMaterials({
  tool,
  reportsOnly = false,
}: {
  tool: Pick<ToolDetail, "code" | "remarks" | "history">;
  reportsOnly?: boolean;
}) {
  const [preview, setPreview] = useState<{ title: string; src: string }>();
  const images = reportsOnly ? [] : tool.history.flatMap((row) => row.toolImages ?? []);
  const inspections = tool.history.filter((row) => row.inspectionReport);
  function thumbnail(src: string, label: string) {
    const title = `${tool.code} · ${label}`;
    return (
      <button
        key={label}
        type="button"
        className="bg-background hover:border-primary rounded-md border p-1"
        aria-label={`预览${title}`}
        onClick={() => setPreview({ title, src })}
      >
        <Image unoptimized src={src} alt={label} width={96} height={80} className="h-20 w-24 object-contain" />
      </button>
    );
  }
  return (
    <>
      {!reportsOnly && (
        <dl className="space-y-2">
          <dt className="text-muted-foreground text-xs">工器具图片</dt>
          <dd className="flex flex-wrap gap-2">
            {images.length ? images.map((src, i) => thumbnail(src, `工器具图片 ${i + 1}`)) : "暂无图片"}
          </dd>
          <dt className="text-muted-foreground text-xs">备注</dt>
          <dd className="wrap-anywhere whitespace-pre-wrap">{tool.remarks || "—"}</dd>
        </dl>
      )}
      <section className="space-y-2">
        <h3 className="font-medium">{reportsOnly ? "历版检验记录" : "检验记录"}</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="data-table" aria-label="检验记录">
            <thead>
              <tr>
                <th>序号</th>
                <th>
                  <span className="text-destructive" aria-hidden>
                    *
                  </span>
                  校验日期
                </th>
                <th>下次校验日期</th>
                <th>
                  <span className="text-destructive" aria-hidden>
                    *
                  </span>
                  校验报告/合格证
                </th>
              </tr>
            </thead>
            <tbody>
              {inspections.map((row, index) => (
                <tr key={row.version}>
                  <td>{index + 1}</td>
                  <td>{row.lastCheckDate}</td>
                  <td>{row.nextCheckDate}</td>
                  <td>
                    {row.inspectionReport && thumbnail(row.inspectionReport, `V${row.version} 校验报告或合格证`)}
                    {reportsOnly && (
                      <p className="text-muted-foreground text-xs wrap-anywhere">
                        V{row.version} · {row.cycleMonths} 个月
                        {row.code !== tool.code && ` · 当时编号 ${row.code}`}
                      </p>
                    )}
                  </td>
                </tr>
              ))}
              {!inspections.length && (
                <tr>
                  <td colSpan={4} className="text-muted-foreground text-center">
                    暂无数据
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {preview && (
        <PreviewDialog title={preview.title} onClose={() => setPreview(undefined)}>
          <Image
            unoptimized
            src={preview.src}
            alt={preview.title}
            width={1200}
            height={900}
            className="h-full w-full object-contain"
          />
        </PreviewDialog>
      )}
    </>
  );
}
