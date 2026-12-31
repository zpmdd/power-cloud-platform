import { useRef, useState } from "react";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { type Entry, FilterChoice } from "./shared";
import type { Holder } from "./statistics";

type Fields = Holder & { number: string; reviewDate: string; category: string };
const actions = { baseline: "原有记录（首次留存）", create: "新增", update: "修改", void: "已作废" };
type HistoryEvent = {
  stationId: string;
  certificateId: string;
  version: number;
  at: string;
  role: Role | null;
  action: keyof typeof actions;
  reason: string;
  fields: Fields;
};
type PanelProps = { path: string; close: () => void };
export type HistoryPanel = { kind: "voided" } | { kind: "history"; id: string };

const emptyFilters = { person: "", category: "", number: "" };
const historyFields = ["person", "personId", "department", "project", "category", "number", "reviewDate"];

function validHistory(data: unknown, stationId: string, id: string): data is HistoryEvent[] {
  return (
    Array.isArray(data) &&
    data.every(
      (event) =>
        event?.stationId === stationId &&
        typeof event.certificateId === "string" &&
        event.certificateId.length > 0 &&
        (id ? event.certificateId === id : event.action === "void") &&
        Object.hasOwn(actions, event.action) &&
        (event.role === null || Object.hasOwn(roles, event.role)) &&
        Number.isInteger(event.version) &&
        typeof event.at === "string" &&
        typeof event.reason === "string" &&
        historyFields.every((field) => typeof event.fields?.[field] === "string"),
    )
  );
}

function filterVoided(events: HistoryEvent[], filters: typeof emptyFilters) {
  const person = filters.person.trim().toLowerCase();
  const number = filters.number.trim().toLowerCase();
  return events.filter(
    ({ fields }) =>
      (!person || fields.person.toLowerCase().includes(person) || fields.personId.toLowerCase().includes(person)) &&
      (!filters.category || filters.category === fields.category) &&
      (!number || fields.number.toLowerCase().includes(number)),
  );
}

export function CertificateHistory({ panel, path, close }: PanelProps & { panel: HistoryPanel }) {
  const { role, station } = useStation();
  const [picked, setPicked] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  function showRecord(id: string) {
    setPicked(id);
    heading.current?.focus();
  }
  const [filters, setFilters] = useState(emptyFilters);
  const id = panel.kind === "history" ? panel.id : picked;
  const report = useResource<unknown>(role, id ? `${path}/${encodeURIComponent(id)}/history` : `${path}/voided`);
  const events = validHistory(report.data, station.id, id) ? report.data : undefined;
  // /voided 返回本站全部作废事件。类别从作废时的字段取值，单证版本历史不套用列表条件。
  const voided = id ? [] : (events ?? []);
  const categories = [...new Set(voided.map(({ fields }) => fields.category))].sort((a, b) =>
    a.localeCompare(b, "zh-CN"),
  );
  const rows = id ? (events ?? []) : filterVoided(voided, filters);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
        {...(id && { "aria-describedby": undefined })}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1} aria-live="polite">
            {id ? "证件历史" : "作废记录"}
          </DialogTitle>
          {!id && <DialogDescription>按作废时的信息查询，独立于在册筛选</DialogDescription>}
        </DialogHeader>
        {picked && (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => showRecord("")}>
            返回作废记录
          </Button>
        )}
        {!events && (
          <Pending
            error={report.data !== undefined ? "证件记录不完整或与当前站点、证件不符，请重新读取。" : report.error}
            reload={report.reload}
          />
        )}
        {voided.length > 0 && (
          <div className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="voided-person">人员</Label>
                <Input
                  id="voided-person"
                  type="search"
                  maxLength={60}
                  value={filters.person}
                  onChange={(e) => setFilters({ ...filters, person: e.target.value })}
                />
              </div>
              <FilterChoice
                label="证件类别"
                value={filters.category}
                options={categories.map((name) => [name, name])}
                userNamed
                change={(category) => setFilters({ ...filters, category })}
              />
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="voided-number">证件编号</Label>
                <Input
                  id="voided-number"
                  type="search"
                  maxLength={60}
                  placeholder="部分或完整证件编号"
                  value={filters.number}
                  onChange={(e) => setFilters({ ...filters, number: e.target.value })}
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span role="status" className="text-muted-foreground tabular-nums">
                匹配 {rows.length} / {voided.length} 条
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={!filters.person && !filters.category && !filters.number}
                onClick={() => setFilters(emptyFilters)}
              >
                重置筛选
              </Button>
            </div>
          </div>
        )}
        {events?.length === 0 && <Empty>{id ? "暂无证件历史" : "本站暂无作废记录"}</Empty>}
        {voided.length > 0 && !rows.length && <Empty>未找到符合条件的作废记录</Empty>}
        {!!rows.length && <CertificateVersions rows={rows} showRecord={id ? undefined : showRecord} />}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}

export function CertificateVersions({ rows, showRecord }: { rows: HistoryEvent[]; showRecord?: (id: string) => void }) {
  return (
    <ol className="min-w-0 divide-y text-sm" aria-label={showRecord ? "本站作废记录" : "自首次留存起的证件版本"}>
      {rows.map(({ fields, at, role, action, version, reason, certificateId }) => (
        <li key={`${certificateId}/${version}`} className="space-y-2 py-3 wrap-anywhere">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <strong className="whitespace-nowrap">
              V{version} {actions[action]}
            </strong>
            <time dateTime={at} className="text-muted-foreground whitespace-nowrap tabular-nums">
              {timestamp(at)}
            </time>
            {role && <span className="text-muted-foreground whitespace-nowrap">{roles[role].name}</span>}
            {showRecord && (
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                aria-label={`查看历史 · ${fields.person}（${fields.personId}） · ${fields.category} · ${fields.number}`}
                onClick={() => showRecord(certificateId)}
              >
                查看历史
              </Button>
            )}
          </div>
          <div className="grid gap-x-4 gap-y-1 whitespace-pre-wrap sm:grid-cols-2">
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span>{fields.person}</span>
              <span className="text-muted-foreground">
                <span className="sr-only">人员编号 </span>
                {fields.personId}
              </span>
            </p>
            <p className="flex flex-wrap gap-x-2">
              <span>
                <span className="sr-only">部门 </span>
                {fields.department}
              </span>
              <span>
                <span className="sr-only">项目部 </span>
                {fields.project}
              </span>
            </p>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span>{fields.category}</span>
              <strong>
                <span className="sr-only">证件编号 </span>
                {fields.number}
              </strong>
            </p>
            <p>
              复审日期{" "}
              <time dateTime={fields.reviewDate} className="whitespace-nowrap tabular-nums">
                {fields.reviewDate}
              </time>
            </p>
          </div>
          {reason && (
            <p className="bg-muted rounded-md p-2 whitespace-pre-wrap">
              <strong>作废原因</strong> {reason}
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

export function VoidDialog({
  item,
  trigger,
  path,
  close,
  refresh,
}: PanelProps & { item: Entry & Fields; trigger: HTMLButtonElement; refresh: () => void }) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const ready = !busy && !failure?.conflict && confirm && Boolean(reason.trim());
  function submit() {
    if (!ready) return;
    void execute(
      (signal) =>
        jsonRequest<Entry>(role, `${path}/${encodeURIComponent(item.id)}/void`, signal, {
          method: "POST",
          body: { version: item.version, reason: reason.trim(), confirm },
        }),
      () => {
        toast.success("证件已作废，可在作废记录中查看历史");
        refresh();
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle>作废证件</DialogTitle>
          <DialogDescription>作废不可撤销。证件退出在册统计，历史和培训资料保留。</DialogDescription>
        </DialogHeader>
        <div className="bg-muted space-y-1 rounded-lg p-3 wrap-anywhere">
          <p>
            {station.name} · V{item.version}
          </p>
          <p className="font-medium">
            {item.person} · {item.personId} · {item.category}
          </p>
          <p>
            {item.number} · 复审日期 {item.reviewDate}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="training-void-reason">作废原因（必填，最多 240 字）</Label>
          <Textarea
            id="training-void-reason"
            required
            disabled={busy}
            value={reason}
            maxLength={240}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <Label htmlFor="training-void-confirm" className="items-start leading-relaxed">
          <input
            id="training-void-confirm"
            className="mt-1 size-4 shrink-0"
            type="checkbox"
            disabled={busy}
            checked={confirm}
            onChange={(event) => setConfirm(event.target.checked)}
          />
          已核对人员与证件编号，确认作废
        </Label>
        <Failure failure={failure} onRefresh={refresh} />
        <DialogFooter>
          <Button disabled={busy} variant="outline" onClick={close}>
            取消
          </Button>
          <Button disabled={!ready} variant="destructive" onClick={submit}>
            {busy ? "正在作废…" : "确认作废"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
