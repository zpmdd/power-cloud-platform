import { useState } from "react";

import { CircleCheck, CircleDashed, FilePenLine, FileText, Save, Send } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { monthLabel, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { Choice } from "./choice";

type Summary = {
  id: string;
  project: string;
  month: string;
  version: number;
  templateVersion: number;
  status: "draft" | "submitted";
  total: number;
  filled: number;
  issues: number;
  updatedAt: string;
};
type Answer = { id: string; result: string; note: string };
type Item = Answer & { name: string; category: string; version: number; categoryVersion: number };
type Report = Omit<Summary, "status" | "id" | "updatedAt"> & {
  id: string | null;
  status: Summary["status"] | "pending";
  updatedAt: string | null;
  submittedAt: string | null;
  items: Item[];
};

function Status({ value }: { value: Report["status"] }) {
  const label = { pending: "待填报", draft: "草稿", submitted: "已提交" }[value];
  const Icon = value === "submitted" ? CircleCheck : CircleDashed;
  const color = {
    pending: "text-muted-foreground",
    draft: "text-(--series-primary)",
    submitted: "text-(--series-secondary)",
  }[value];
  return (
    <span className={`inline-flex items-center gap-1 text-[0.8125rem] ${color}`}>
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

function Results({ items }: { items: Item[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table">
        <thead>
          <tr>
            <th>检查项目</th>
            <th>结果</th>
            <th>备注</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className="w-1/2 min-w-40 [overflow-wrap:anywhere] whitespace-normal">
                <div className="text-muted-foreground mb-1 text-xs">{item.category}</div>
                <span className="font-medium">{item.name}</span>
              </td>
              <td className="w-20">
                {!item.result && <span className="text-muted-foreground">待填</span>}
                {item.result === "ok" && <span className="text-(--series-secondary)">正常</span>}
                {item.result === "issue" && <span className="text-destructive font-medium">异常</span>}
              </td>
              <td className="min-w-24 [overflow-wrap:anywhere] whitespace-pre-wrap">{item.note || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportDialog({
  source,
  close,
  refresh,
  saved,
}: {
  source: string | Report;
  close: () => void;
  refresh: () => void;
  saved: (next: Report) => void;
}) {
  const { role, station } = useStation();
  const detail = useResource<Report>(
    role,
    typeof source === "string" ? stationPath(station.id, `checklists/reports/${source}`) : null,
  );
  const report = typeof source === "string" ? detail.data : source;
  const [editing, setEditing] = useState(typeof source !== "string");
  const [confirmation, setConfirmation] = useState<"submit" | "discard" | null>(null);
  const [changes, setChanges] = useState<Record<string, Answer>>({});
  const { busy, failure, execute } = useOperation();
  const lock = busy || Boolean(failure?.conflict);
  const items = report?.items.map((item) => ({ ...item, ...changes[item.id] })) ?? [];
  const filled = items.filter((item) => item.result).length;
  const issues = items.filter((item) => item.result === "issue").length;

  function change({ id, result, note }: Answer) {
    setChanges((previous) => ({ ...previous, [id]: { id, result, note } }));
  }

  function dismiss() {
    if (busy) return;
    if (Object.keys(changes).length) setConfirmation("discard");
    else close();
  }

  function write(action: "save" | "submit") {
    if (!report || !editing || role !== "operator" || lock) return;
    const path = report.id ? `checklists/reports/${report.id}` : "checklists/reports";
    const fields = report.id
      ? { version: report.version }
      : { month: report.month, templateVersion: report.templateVersion };
    setConfirmation(null);
    void execute(
      (signal) =>
        jsonRequest<Report>(role, stationPath(station.id, path), signal, {
          method: report.id ? "PUT" : "POST",
          body: { ...fields, action, answers: Object.values(changes) },
        }),
      saved,
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{editing ? "月度检查填报" : "月度检查详情"}</DialogTitle>
          <DialogDescription>
            {station.name}
            {report && (
              <>
                {" "}
                · {monthLabel(report.month)} · {report.project} · 模板 V{report.templateVersion}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {!report && <Pending {...detail} />}
        {report && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] tabular-nums">
              <Status value={report.status} />
              <span aria-live="polite">
                已填 {filled} / {items.length} 项 · 异常 {issues} 项
              </span>
              {report.submittedAt && (
                <span className="text-muted-foreground">提交于 {timestamp(report.submittedAt)}</span>
              )}
            </div>
            {editing ? (
              <div className="min-h-24 min-w-0 divide-y overflow-y-auto border-y px-1">
                {items.map((item, index) => (
                  <div key={item.id} className="space-y-2 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
                        <p className="text-muted-foreground mb-1 text-xs">{item.category}</p>
                        <p className="font-medium">
                          {index + 1}. {item.name}
                        </p>
                      </div>
                      <ToggleGroup
                        type="single"
                        variant="outline"
                        size="sm"
                        value={item.result}
                        disabled={lock || !!confirmation}
                        aria-label={`${item.category} · ${item.name}的检查结果`}
                        onValueChange={(result) => change({ ...item, result })}
                      >
                        <ToggleGroupItem
                          value="ok"
                          className="data-[state=on]:text-background px-4 data-[state=on]:bg-(--series-secondary)"
                        >
                          正常
                        </ToggleGroupItem>
                        <ToggleGroupItem
                          value="issue"
                          className="data-[state=on]:bg-destructive px-4 data-[state=on]:text-white"
                        >
                          异常
                        </ToggleGroupItem>
                      </ToggleGroup>
                    </div>
                    <Textarea
                      rows={1}
                      maxLength={300}
                      disabled={lock || !!confirmation}
                      value={item.note}
                      aria-label={`${item.category} · ${item.name}的备注`}
                      placeholder="备注（选填）"
                      className="min-h-9 text-[0.8125rem]"
                      onChange={(event) => change({ ...item, note: event.target.value })}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <Results items={items} />
            )}
            <Failure failure={failure} onRefresh={refresh} />
            {editing && (
              <p role="status" className="text-muted-foreground text-[0.8125rem]">
                {!confirmation && "可先保存草稿。全部项目填写后才能提交。"}
                {confirmation === "submit" &&
                  `本月共 ${items.length} 项，异常 ${issues} 项。提交后不能修改，确认提交吗？`}
                {confirmation === "discard" && "本次修改尚未保存，确认放弃吗？"}
              </p>
            )}
            <DialogFooter>
              {confirmation ? (
                <>
                  <Button variant="outline" onClick={() => setConfirmation(null)}>
                    返回填写
                  </Button>
                  {confirmation === "discard" ? (
                    <Button variant="destructive" onClick={close}>
                      放弃修改
                    </Button>
                  ) : (
                    <Button disabled={lock} onClick={() => write("submit")}>
                      确认提交
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <Button variant="outline" disabled={busy} onClick={dismiss}>
                    {editing ? "取消" : "关闭"}
                  </Button>
                  {!editing && report.status === "draft" && role === "operator" && (
                    <Button onClick={() => setEditing(true)}>继续填报</Button>
                  )}
                  {editing && (
                    <>
                      <Button variant="secondary" disabled={lock} onClick={() => write("save")}>
                        <Save />
                        保存草稿
                      </Button>
                      <Button disabled={lock || filled !== items.length} onClick={() => setConfirmation("submit")}>
                        <Send />
                        {busy ? "处理中…" : "提交"}
                      </Button>
                    </>
                  )}
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Monthly({ manage }: { manage: () => void }) {
  const { role, station, month } = useStation();
  const [status, setStatus] = useState("all");
  const [period, setPeriod] = useState("all");
  const [source, setSource] = useState<Report | string>();
  const form = useResource<Report>(role, stationPath(station.id, `checklists/form?month=${month}`));
  const filters = new URLSearchParams();
  if (status !== "all") filters.set("status", status);
  if (period !== "all") filters.set("month", month);
  const history = useResource<Summary[]>(role, stationPath(station.id, `checklists/reports?${filters.toString()}`));
  const current = form.data;

  function refresh() {
    setSource(undefined);
    form.reload();
    history.reload();
  }

  function saved(next: Report) {
    setSource(undefined);
    if (next.month === month) form.replace(next);
    history.reload();
    toast.success(monthLabel(next.month) + (next.status === "draft" ? "草稿已保存" : "检查记录已提交"));
  }

  return (
    <div className="space-y-5">
      <section className="panel overflow-hidden">
        {!current && <Pending {...form} />}
        {current && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 @xl:px-5">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="panel-title">{monthLabel(month)}检查表</h2>
                  <Status value={current.status} />
                </div>
                <p className="text-muted-foreground text-xs">
                  {current.project} · {current.id ? "模板快照" : "当前模板"} V{current.templateVersion}
                  {current.updatedAt && <> · 更新于 {timestamp(current.updatedAt)}</>}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                {current.total > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs tabular-nums">
                      已填 {current.filled} / {current.total} 项 · 异常 {current.issues} 项
                    </p>
                    <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                      <div
                        className="h-full rounded-full bg-(--series-secondary)"
                        style={{ width: `${(current.filled / current.total) * 100}%` }}
                      />
                    </div>
                  </div>
                )}
                {current.total > 0 && current.status !== "submitted" && role === "operator" && (
                  <Button onClick={() => setSource(current)}>
                    <FilePenLine />
                    {current.id ? "继续填报" : "开始填报"}
                  </Button>
                )}
              </div>
            </div>
            {current.total ? (
              <Results items={current.items} />
            ) : (
              <Empty>
                本站还没有可填报的检查项。
                <Button variant="outline" onClick={manage}>
                  查看检查项
                </Button>
              </Empty>
            )}
            {current.status !== "submitted" && current.total > 0 && (
              <p className="text-muted-foreground border-t px-4 py-3 text-xs">
                {current.id
                  ? "本月已保留首次保存时的检查项，后续维护不会修改本表。"
                  : "首次保存时将固定本月的检查项及类别。"}
              </p>
            )}
          </>
        )}
      </section>

      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
          <h2 className="panel-title">填报记录</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Choice
              label="记录月份"
              value={period}
              onChange={setPeriod}
              options={[
                ["all", "全部月份"],
                ["selected", monthLabel(month)],
              ]}
            />
            <Choice
              label="填报状态"
              value={status}
              onChange={setStatus}
              options={[
                ["all", "全部状态"],
                ["draft", "草稿"],
                ["submitted", "已提交"],
              ]}
            />
          </div>
        </div>
        {!history.data && <Pending {...history} />}
        {history.data &&
          (history.data.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>年月</th>
                    <th className="hidden @2xl:table-cell">项目部</th>
                    <th>填报状态</th>
                    <th className="hidden @md:table-cell">已填 / 总项</th>
                    <th className="hidden @lg:table-cell">异常</th>
                    <th className="hidden @4xl:table-cell">更新时间</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.map((record) => (
                    <tr key={record.id}>
                      <td className="font-medium">{record.month}</td>
                      <td className="hidden @2xl:table-cell">{record.project}</td>
                      <td>
                        <Status value={record.status} />
                      </td>
                      <td className="hidden @md:table-cell">
                        {record.filled} / {record.total}
                      </td>
                      <td className="hidden @lg:table-cell">{record.issues}</td>
                      <td className="text-muted-foreground hidden @4xl:table-cell">{timestamp(record.updatedAt)}</td>
                      <td className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-(--series-primary)"
                          aria-label={`${record.month} 填报详情`}
                          onClick={() => setSource(record.id)}
                        >
                          <FileText />
                          详情
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              暂无符合条件的填报记录。
              {(status !== "all" || period !== "all") && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPeriod("all");
                    setStatus("all");
                  }}
                >
                  清除筛选
                </Button>
              )}
            </Empty>
          ))}
      </section>
      {source && <ReportDialog source={source} close={() => setSource(undefined)} refresh={refresh} saved={saved} />}
    </div>
  );
}
