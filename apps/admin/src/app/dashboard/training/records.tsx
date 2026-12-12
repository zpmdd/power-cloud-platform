import { useEffect, useState } from "react";

import Image from "next/image";

import { Download, FileImage, FileText, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { monthLabel, timestamp } from "@/lib/power";

import { MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Editor, type Entry, Field, Heading } from "./shared";

const stages = { planned: "待签到", held: "待评估", evaluated: "已评估" };
type Lesson = Entry & {
  date: string;
  title: string;
  owner: string;
  project: string;
  attendees: number;
  content: string;
  assessment: string;
  status: keyof typeof stages;
};
type Attachment = { name: string; mime: string; base64: string };
type LessonDetail = Lesson & { attachments: [Attachment, Attachment] };

export function Records() {
  const { station, role, month } = useStation();
  const editable = role === "operator";
  const [project, setProject] = useState("");
  const [keyword, setKeyword] = useState("");
  const [editor, setEditor] = useState<{ entry?: Lesson }>();
  const [detailId, setDetailId] = useState("");
  const query = new URLSearchParams({ month });
  if (project.trim()) query.set("project", project.trim());
  if (keyword.trim()) query.set("keyword", keyword.trim());
  const report = useResource<{ records: Lesson[]; attendees: number }>(
    role,
    stationPath(station.id, `training/records?${query}`),
  );
  const data = report.data;
  function reset() {
    setProject("");
    setKeyword("");
  }
  function refresh() {
    setDetailId("");
    setEditor(undefined);
    report.reload();
  }

  const [year, sequence] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, sequence, 0)).getUTCDate();

  return (
    <>
      <Heading reload={refresh}>
        <MonthSelect />
        {editable && (
          <Button onClick={() => setEditor({})}>
            <Plus />
            新增培训
          </Button>
        )}
      </Heading>
      <TabsContent value="records" className="panel min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="panel-title">{monthLabel(month)}培训记录</h2>
            {data && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {data.records.length} 场 · 签到 {data.attendees} 人次
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              aria-label="按项目部筛选培训"
              placeholder="项目部"
              value={project}
              className="w-36"
              maxLength={60}
              onChange={(e) => setProject(e.target.value)}
            />
            <Input
              type="search"
              aria-label="搜索培训项目、内容或负责人"
              placeholder="培训项目、内容或负责人"
              className="w-52"
              value={keyword}
              maxLength={100}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Button variant="outline" disabled={!project && !keyword} onClick={reset}>
              重置
            </Button>
          </div>
        </div>
        {!data && <Pending {...report} />}
        {data && !data.records.length && (
          <Empty>{project || keyword ? "未找到匹配的培训记录" : "该站本月暂无培训记录"}</Empty>
        )}
        {data && data.records.length > 0 && (
          <div className="overflow-x-auto">
            <table className="data-table" aria-label="月度培训记录">
              <thead>
                <tr>
                  <th>培训日期</th>
                  <th>培训项目与内容</th>
                  <th>项目部</th>
                  <th>负责人</th>
                  <th className="text-right">签到人数</th>
                  <th>状态</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {data.records.map((item) => (
                  <tr key={item.id}>
                    <td>{item.date}</td>
                    <td>
                      <p className="max-w-64 truncate font-medium" title={item.title}>
                        {item.title}
                      </p>
                      <p className="text-muted-foreground mt-1 max-w-64 truncate text-xs" title={item.content}>
                        {item.content}
                      </p>
                    </td>
                    <td className="max-w-48 truncate" title={item.project}>
                      {item.project}
                    </td>
                    <td className="max-w-36 truncate" title={item.owner}>
                      {item.owner}
                    </td>
                    <td className="text-right">{item.attendees}</td>
                    <td className={item.status === "evaluated" ? "text-(--series-secondary)" : "text-muted-foreground"}>
                      {stages[item.status]}
                    </td>
                    <td className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-(--series-primary)"
                        onClick={() => setDetailId(item.id)}
                      >
                        <FileImage />
                        图文详情
                      </Button>
                      {editable && (
                        <Button size="sm" variant="ghost" onClick={() => setEditor({ entry: item })}>
                          修改
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TabsContent>
      {detailId && <RecordDetail id={detailId} close={() => setDetailId("")} />}
      {editable && editor && (
        <Editor
          kind="records"
          entry={editor.entry}
          close={() => setEditor(undefined)}
          refresh={refresh}
          saved={() => {
            reset();
            refresh();
          }}
        >
          <Field
            label="培训日期"
            type="date"
            name="date"
            defaultValue={editor.entry?.date ?? `${month}-01`}
            min={`${month}-01`}
            max={`${month}-${lastDay}`}
          />
          <Field label="项目部" name="project" defaultValue={editor.entry?.project} />
          <div className="sm:col-span-2">
            <Field label="培训项目" name="title" maxLength={100} defaultValue={editor.entry?.title} />
          </div>
          <Field label="负责人" name="owner" defaultValue={editor.entry?.owner} />
          <Field
            label="签到人数"
            name="attendees"
            type="number"
            min={0}
            max={9999}
            step={1}
            defaultValue={editor.entry?.attendees ?? 0}
          />
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="training-content">培训内容</Label>
            <Textarea
              id="training-content"
              name="content"
              required
              maxLength={2000}
              rows={4}
              defaultValue={editor.entry?.content}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="training-assessment">效果评估（签到后选填）</Label>
            <Textarea
              id="training-assessment"
              name="assessment"
              maxLength={500}
              defaultValue={editor.entry?.assessment}
            />
            <p className="text-muted-foreground text-xs">保存时按记录生成进度图和 PDF 摘要，均为虚构样例。</p>
          </div>
        </Editor>
      )}
    </>
  );
}

function RecordDetail({ id, close }: { id: string; close: () => void }) {
  const { station, role } = useStation();
  const report = useResource<LessonDetail>(role, stationPath(station.id, `training/records/${id}`));
  const item = report.data;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug wrap-anywhere">{item?.title ?? "培训详情"}</DialogTitle>
          <DialogDescription>{station.name} · 培训图文详情</DialogDescription>
        </DialogHeader>
        {!item && <Pending {...report} />}
        {item && (
          <div className="min-w-0 space-y-4 wrap-anywhere">
            <div className="text-muted-foreground text-xs">
              {item.date} · {item.project} · 负责人 {item.owner} · {stages[item.status]}
            </div>
            <div className="space-y-1">
              <h3 className="font-medium">培训内容</h3>
              <p className="leading-relaxed whitespace-pre-wrap">{item.content}</p>
            </div>
            <div className="space-y-1">
              <h3 className="font-medium">效果评估 · 签到 {item.attendees} 人次</h3>
              <p className="leading-relaxed whitespace-pre-wrap">{item.assessment || "暂无评估记录"}</p>
            </div>
            <Materials attachments={item.attachments} />
            <p className="text-muted-foreground text-xs">
              V{item.version} · 更新于 {timestamp(item.updatedAt)} · 材料由虚构记录生成
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Materials({ attachments }: { attachments: LessonDetail["attachments"] }) {
  const [image, pdf] = attachments;
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    const bytes = Uint8Array.from(atob(pdf.base64), (char) => char.charCodeAt(0));
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [pdf.base64]);
  const imageSrc = `data:${image.mime};base64,${image.base64}`;
  return (
    <div className="space-y-3">
      <Image
        unoptimized
        src={imageSrc}
        width={840}
        height={220}
        className="h-auto w-full"
        alt="培训进度示意图，展示课程登记、人员签到和效果评估"
      />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" asChild>
          <a href={imageSrc} download={image.name}>
            <Download />
            下载进度图
          </a>
        </Button>
        {url && (
          <>
            <Button size="sm" aria-expanded={preview} onClick={() => setPreview(!preview)}>
              <FileText />
              {preview ? "收起 PDF" : "预览 PDF"}
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={url} download={pdf.name}>
                <Download />
                下载 PDF
              </a>
            </Button>
          </>
        )}
      </div>
      {preview && url && (
        <iframe className="h-[52dvh] w-full rounded-lg border" src={`${url}#view=FitH`} title="培训摘要 PDF 预览" />
      )}
    </div>
  );
}
