import { useState } from "react";

import { FileImage, Plus } from "lucide-react";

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
import { type Attachment, Materials } from "./materials";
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
type LessonDetail = Lesson & { attachments: [Attachment, Attachment] };
type MonthlyReport = { records: Lesson[]; attendees: number; projects?: string[] };
const projectModes = { projectExact: "项目部全称", project: "项目部关键词" };
type ProjectMode = keyof typeof projectModes;

function useMonthlyReport(mode: ProjectMode, project: string, keyword: string) {
  const { station, role, month } = useStation();
  const path = stationPath(station.id, "training/records");
  const query = new URLSearchParams({ month });
  if (project) query.set(mode, project);
  if (keyword) query.set("keyword", keyword);
  const report = useResource<MonthlyReport>(role, `${path}?${query}`);

  // 旧服务明确拒绝新条件时，先查包含该名称的记录，再按全称重新核算明细和人次。
  const legacy = query.has("projectExact") && report.error === "不支持该筛选条件";
  const fallbackQuery = new URLSearchParams({ month, project });
  if (keyword) fallbackQuery.set("keyword", keyword);
  const fallback = useResource<MonthlyReport>(role, legacy ? `${path}?${fallbackQuery}` : null);
  if (!legacy) return report;
  if (!fallback.data) return fallback;
  const records = fallback.data.records.filter((item) => item.project === project);
  return {
    ...fallback,
    data: { ...fallback.data, records, attendees: records.reduce((n, row) => n + row.attendees, 0) },
  };
}

export function Records() {
  const { role, month } = useStation();
  const editable = role === "operator";
  const [mode, setMode] = useState<ProjectMode>("projectExact");
  const [project, setProject] = useState("");
  const [keyword, setKeyword] = useState("");
  const [editor, setEditor] = useState<{ entry?: Lesson }>();
  const [detailId, setDetailId] = useState("");
  const report = useMonthlyReport(mode, project.trim(), keyword.trim());
  const data = report.data;
  const exact = mode === "projectExact";
  const projects = data?.projects ?? [...new Set(data?.records.map((row) => row.project))];
  function reset() {
    setMode("projectExact");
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
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-baseline gap-2" aria-live="polite">
            <h2 className="panel-title">{monthLabel(month)}培训记录</h2>
            {data && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {data.records.length} 条记录 · 已签到 {data.records.filter((row) => row.attendees > 0).length} 场 · 签到{" "}
                {data.attendees} 人次
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <fieldset className="bg-muted flex gap-1 rounded-lg p-1">
              <legend className="sr-only">项目部匹配方式</legend>
              {(Object.keys(projectModes) as ProjectMode[]).map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant={mode === key ? "outline" : "ghost"}
                  size="sm"
                  aria-pressed={mode === key}
                  onClick={() => setMode(key)}
                >
                  {projectModes[key]}
                </Button>
              ))}
            </fieldset>
            <Input
              type="search"
              aria-label={projectModes[mode]}
              aria-describedby="training-project-help"
              placeholder={exact ? "选择或输入项目部全称" : "输入部分项目部名称"}
              list={exact ? "training-project-options" : undefined}
              value={project}
              className="min-w-0 flex-1 basis-48"
              maxLength={60}
              onChange={(e) => setProject(e.target.value)}
            />
            <datalist id="training-project-options">
              {projects.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <Input
              type="search"
              aria-label="搜索培训项目、内容或负责人"
              placeholder="培训项目、内容或负责人"
              className="min-w-0 flex-1 basis-52"
              value={keyword}
              maxLength={100}
              onChange={(e) => setKeyword(e.target.value)}
            />
            <Button variant="outline" disabled={exact && !project && !keyword} onClick={reset}>
              重置筛选
            </Button>
          </div>
          <p id="training-project-help" className="text-muted-foreground text-xs leading-relaxed">
            {exact ? "按项目部全称精确匹配，留空查看全部项目部。" : "项目部名称包含该关键词的记录都会计入合计。"}
            可同时搜索培训项目、内容或负责人。
          </p>
        </div>
        {!data && <Pending {...report} />}
        {data && !data.records.length && (
          <Empty>{project.trim() || keyword.trim() ? "未找到匹配的培训记录" : "该站本月暂无培训记录"}</Empty>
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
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
              <p className="max-h-36 overflow-y-auto leading-relaxed whitespace-pre-wrap">{item.content}</p>
            </div>
            <div className="space-y-1">
              <h3 className="font-medium">效果评估 · 签到 {item.attendees} 人次</h3>
              <p className="max-h-36 overflow-y-auto leading-relaxed whitespace-pre-wrap">
                {item.assessment || "暂无评估记录"}
              </p>
            </div>
            <Materials
              attachments={item.attachments}
              title={item.title}
              content={item.content}
              assessment={item.assessment}
            />
            <p className="text-muted-foreground text-xs">
              V{item.version} · 更新于 {timestamp(item.updatedAt)} · 材料由虚构记录生成
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
