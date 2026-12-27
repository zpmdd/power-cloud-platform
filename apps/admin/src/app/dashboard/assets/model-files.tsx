import { useEffect, useState } from "react";

import { Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { PreviewDialog } from "../_components/preview-dialog";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import type { Model, ModelFile } from "./assets";

type Sheet = { stationId: string; model: string; id: string; pdfBase64: string; fields: [string, string][] };

function DocumentPage({ sheet }: { sheet: Sheet }) {
  const [url, setUrl] = useState<string>();
  const [textOnly, setTextOnly] = useState(false);
  useEffect(() => {
    if (!navigator.pdfViewerEnabled) return;
    try {
      const content = atob(sheet.pdfBase64);
      if (!content.startsWith("%PDF-")) return;
      const bytes = Uint8Array.from(content, (char) => char.charCodeAt(0));
      const src = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setUrl(src);
      return () => URL.revokeObjectURL(src);
    } catch {
      setUrl(undefined);
    }
  }, [sheet.pdfBase64]);
  const text = (
    <section className="bg-card space-y-3 p-4 text-sm">
      <h3 className="panel-title">设备型号 · {sheet.model} · 虚构样例</h3>
      <dl className="divide-y">
        {sheet.fields.map(([label, value]) => (
          <div key={label} className="grid gap-2 py-3 sm:grid-cols-2">
            <dt>{label}</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground text-xs">仅供档案演示，禁止用于现场作业。</p>
    </section>
  );
  return (
    <div className="space-y-2 p-3">
      {url && (
        <Button size="sm" variant="outline" onClick={() => setTextOnly(!textOnly)}>
          {textOnly ? "查看 PDF" : "查看同页文字"}
        </Button>
      )}
      {url && !textOnly ? (
        <object aria-label="型号参数 PDF" data={url} type="application/pdf" className="h-[66dvh] w-full">
          {text}
        </object>
      ) : (
        text
      )}
    </div>
  );
}

function ModelFileContent({ model, file }: { model: string; file: ModelFile }) {
  const { station, role } = useStation();
  const source = useResource<Sheet>(
    role,
    stationPath(station.id, `assets/models/${encodeURIComponent(model)}/attachments/${encodeURIComponent(file.id)}`),
  );
  const sheet = source.data;
  if (!sheet) return <Pending {...source} />;
  if (
    sheet.stationId !== station.id ||
    sheet.model !== model ||
    sheet.id !== file.id ||
    !Array.isArray(sheet.fields) ||
    !sheet.fields.every(
      (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((value) => typeof value === "string"),
    )
  )
    return <Pending error="附件与当前站点、型号或文件不符" reload={source.reload} />;
  return <DocumentPage sheet={sheet} />;
}

export function ModelFiles({ model }: { model: Model }) {
  const [current, setCurrent] = useState<ModelFile>();
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="panel-title">附件列表</h3>
      <div className="overflow-x-auto rounded-lg border">
        <table aria-label="型号附件" className="data-table">
          <thead>
            <tr>
              <th>序号</th>
              <th>文件名称</th>
              <th>上传时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {!model.attachments?.length && (
              <tr>
                <td colSpan={4} className="text-muted-foreground text-center">
                  {model.attachments ? "暂无数据" : "当前服务未提供型号附件"}
                </td>
              </tr>
            )}
            {model.attachments?.map((file, index) => (
              <tr key={file.id}>
                <td>{index + 1}</td>
                <td>{file.name}</td>
                <td>{file.uploadedAt ? timestamp(file.uploadedAt) : "按需生成，未上传"}</td>
                <td>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-haspopup="dialog"
                    aria-label={`预览 ${file.name}`}
                    onClick={() => setCurrent(file)}
                  >
                    <Eye />
                    预览
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {current && (
        <PreviewDialog title={current.name} onClose={() => setCurrent(undefined)}>
          <ModelFileContent model={model.model} file={current} />
        </PreviewDialog>
      )}
    </section>
  );
}
