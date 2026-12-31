import { useRef, useState } from "react";

import { ChevronRight, History, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  restoreDialogFocus,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Failure, Pending } from "../../_components/state";
import { completionTime } from "./hazard-ledger";
import { ReturnReason } from "./record-fields";
import { HazardSource, Status } from "./records";
import { RevisionDialog } from "./revision-dialog";
import {
  type Action,
  actionsFor,
  assignmentFields,
  cancelledInspection,
  canRevise,
  type DialogProps,
  type DialogState,
  type Hazard,
  isInspection,
  kindOf,
  planFields,
  type RecordKey,
  retainedInspection,
  revisionTitle,
  type SafetyRecord,
  type Snapshot,
  safetyPath,
  today,
  updateRecord,
} from "./safety";

type Props = DialogProps & RecordKey & { edit?: boolean; archive?: boolean; open: (next: DialogState) => void };

export function DetailDialog({ kind, id, refresh, ...props }: Props) {
  const { station, role } = useStation();
  // 加载、详情与修订会替换弹窗，保留第一次打开时的台账入口。
  const opener = useRef<HTMLElement | null>(null);
  const request = useResource<SafetyRecord>(role, safetyPath(station.id, `${kind}/${encodeURIComponent(id)}`));
  const row = request.data;
  if (!row || row.id !== id || row.stationId !== station.id || kindOf(row) !== kind)
    return (
      <Dialog
        open
        onOpenChange={(value) => {
          if (!value) props.close();
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            const target = document.activeElement;
            if (target instanceof HTMLElement && target !== document.body && !target.closest('[role="dialog"]')) {
              opener.current = target;
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{kind === "inspections" ? "检查详情" : "隐患详情"}</DialogTitle>
          </DialogHeader>
          <Pending error={row ? "详情与当前站点或记录不符，请重新加载。" : request.error} reload={request.reload} />
        </DialogContent>
      </Dialog>
    );
  return (
    <DetailContent
      row={row}
      onCloseAutoFocus={(event) => restoreDialogFocus(opener.current, event)}
      {...props}
      refresh={() => {
        refresh();
        request.reload();
      }}
    />
  );
}

const actions = {
  plan: "创建计划",
  revise: "修改检查计划",
  cancel: "撤销误排检查计划",
  execute: "执行检查",
  register: "登记隐患",
  reassign: "调整责任人和期限",
  submit: "提交整改",
  return: "退回整改",
  archive: "归档检查",
};

const fieldNames = {
  project: "项目部",
  unit: "检查单位",
  inspector: "检查人",
  plannedDate: "计划日期",
  content: "检查内容",
  owner: "责任人",
  dueDate: "整改期限",
};

export function Changes({ before, after, plan }: { before: Snapshot; after: Snapshot; plan: boolean }) {
  const fields = plan ? planFields : assignmentFields;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-96 table-fixed text-left text-sm leading-relaxed wrap-anywhere">
        <thead className="text-muted-foreground bg-muted/50">
          <tr>
            <th scope="col" className="w-20 px-2 py-1 font-medium">
              字段
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              变更前
            </th>
            <th scope="col" className="px-2 py-1 font-medium">
              变更后
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {fields.map((key) => (
            <tr key={key} className="align-top">
              <th scope="row" className="px-2 py-1 font-medium">
                {fieldNames[key]}
              </th>
              <td className="text-muted-foreground px-2 py-1 whitespace-pre-wrap">{before[key] || "未填"}</td>
              <td className="px-2 py-1 whitespace-pre-wrap">
                {before[key] === after[key] ? (
                  after[key] || "未填"
                ) : (
                  <strong className="font-semibold text-(--series-primary)">{after[key] || "已清空"}</strong>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Timeline({ row, expanded }: { row: SafetyRecord; expanded?: boolean }) {
  if (!Array.isArray(row.history) || !row.history.length)
    return <p className="text-muted-foreground text-sm">未提供处理记录</p>;
  const firstSubmission = row.history.findIndex((entry) => entry.action === "submit");
  return (
    <details className="border-t pt-3" open={expanded}>
      <summary className="cursor-pointer text-sm font-medium">
        <History className="mx-1.5 inline size-4" />
        处理记录（{row.history.length}）· 北京时间
      </summary>
      <ol className="mt-2 divide-y">
        {row.history.map((entry, index) => {
          let name = actions[entry.action];
          if (entry.action === "archive" && !isInspection(row)) name = "复查销号";
          if (entry.action === "submit" && index > firstSubmission) name = "重新提交整改";
          const version = entry.version ?? index + 1;
          const revision = entry.action === "revise" || entry.action === "reassign";
          return (
            <li key={version} className="space-y-1 py-2">
              <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="text-(--series-primary)">V{version}</span>
                <span className="text-foreground">{name}</span>
                {roles[entry.role].name}
                <time dateTime={entry.at} className="tabular-nums sm:ml-auto">
                  {timestamp(entry.at)}
                </time>
              </div>
              {entry.note && (
                <p className="text-[0.8125rem] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
                  {revision && <span className="text-muted-foreground mr-2">变更原因</span>}
                  {entry.action === "cancel" && <span className="text-muted-foreground mr-2">撤销原因</span>}
                  {entry.note}
                </p>
              )}
              {entry.action === "cancel" && (
                <div className="text-muted-foreground text-xs leading-relaxed [overflow-wrap:anywhere]">
                  <p>
                    撤销前版本 {entry.previousVersion ? `V${entry.previousVersion}` : "未记录"} · 关联隐患
                    {entry.linkedHazardCount ?? "未记录"}
                  </p>
                  {entry.before && (
                    <p>
                      原计划 {entry.before.plannedDate} · {entry.before.unit} · {entry.before.content}
                    </p>
                  )}
                </div>
              )}
              {entry.action === "execute" && (
                <p className="text-muted-foreground text-xs">
                  检查自述（项） · 发现问题 {entry.problemCount ?? "未填"} · 整改 {entry.rectifiedCount ?? "未填"}
                </p>
              )}
              {entry.action === "submit" && (
                <p className="text-muted-foreground text-xs">本次自述完成时间 · {completionTime(entry) || "未填"}</p>
              )}
              {revision && entry.before && entry.after && (
                <Changes plan={entry.action === "revise"} before={entry.before} after={entry.after} />
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

export function Summary({ row, enteringResults = false }: { row: SafetyRecord; enteringResults?: boolean }) {
  const check = isInspection(row);
  function resultField(label: string, value: string | number | null | undefined, empty = "未填") {
    return enteringResults && value == null ? [] : [[label, value ?? empty]];
  }
  const facts = check
    ? [
        ["检查单位", row.unit],
        ["检查人", row.inspector?.length ? row.inspector : "未填"],
        ["计划日期", row.plannedDate],
        ...resultField("实际检查日", row.checkedDate, retainedInspection(row) ? "未执行" : "尚未执行"),
        ...resultField("发现问题数量（自述，项）", row.problemCount),
        ...resultField("整改数量（自述，项）", row.rectifiedCount),
      ]
    : [
        ["整改责任人", row.owner],
        ["发现日期", row.foundDate],
        ["整改期限", row.dueDate],
        ["隐患位置", row.location],
        ["完成时间（最近自述，东八区）", completionTime(row) || "未填"],
      ];
  const result = check ? row.result : row.rectification;
  return (
    <div className="min-w-0 space-y-3 text-sm wrap-anywhere">
      <p className="text-sm font-medium whitespace-pre-wrap">{check ? row.content : row.description}</p>
      <dl className="bg-muted/50 grid gap-x-4 gap-y-3 rounded-lg p-3 sm:grid-cols-2">
        {[["项目部", row.project || "未填项目部"], ...facts].map(([label, value]) => (
          <div key={label} className="min-w-0 space-y-1">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="whitespace-pre-wrap tabular-nums">{value}</dd>
          </div>
        ))}
        {row.archivedAt && (
          <div className="min-w-0 space-y-1">
            <dt className="text-muted-foreground">{check ? "归档时间" : "销号时间"}</dt>
            <dd>{timestamp(row.archivedAt)}</dd>
          </div>
        )}
      </dl>
      {!check && <HazardSource inspectionId={row.inspectionId} />}
      {result && (
        <div className="space-y-1">
          <h3 className="font-medium">{check ? "检查结果" : "最近一次整改说明"}</h3>
          <p className="whitespace-pre-wrap">{result}</p>
        </div>
      )}
      {!check && <ReturnReason hazard={row} />}
    </div>
  );
}

type DetailProps = Omit<Props, keyof RecordKey> & { row: SafetyRecord; onCloseAutoFocus: (event: Event) => void };

const countLabels = { problemCount: "发现问题数量", rectifiedCount: "整改数量" };
const countFields = Object.keys(countLabels) as (keyof typeof countLabels)[];
const validCount = (value: string) => !value || (/^\d+$/.test(value) && Number.isSafeInteger(Number(value)));

function DetailContent({ row, open, saved, refresh, close, edit = false, archive, onCloseAutoFocus }: DetailProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const { station, role } = useStation();
  const check = isInspection(row);
  const inspectionId = check ? null : row.inspectionId;
  const { busy, failure, execute } = useOperation();
  const [note, setNote] = useState("");
  const [checkedDate, setCheckedDate] = useState(today);
  const [counts, setCounts] = useState({ problemCount: "", rectifiedCount: "" });
  const [completedAt, setCompletedAt] = useState<string | null>("");
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(edit);
  const linked = useResource<Hazard[]>(
    role,
    check && row.status !== "planned"
      ? safetyPath(station.id, `hazards?inspectionId=${encodeURIComponent(row.id)}`)
      : null,
  );
  const outstanding = linked.data?.filter((item) => item.status !== "archived").length;
  const readOnly = archive || retainedInspection(row);
  const allowed = readOnly ? [] : actionsFor(role, row);
  const blocked = busy || Boolean(failure?.conflict);
  const canArchive = allowed.includes("archive") && (!check || outstanding === 0);
  const executeCheck = allowed.includes("execute");
  const submitFix = allowed.includes("submit");
  const editable = !readOnly && canRevise(role, row);
  const dateValid = /^[1-9]\d{3}-\d{2}-\d{2}$/.test(checkedDate) && checkedDate <= today();
  const countsValid = countFields.every((key) => validCount(counts[key]));
  const completionValid = completedAt !== null && completedAt <= timestamp(new Date().toISOString()).replace(" ", "T");
  const archiveText = check ? "归档检查" : "复查销号";
  const notesLabel = check ? "检查结果" : "整改说明";
  const reviewHint = check ? "可选填归档意见" : "退回时请说明原因，通过时可选填";
  const messages = {
    execute: "检查结果已保存",
    submit: "整改已提交，等待复查",
    return: "已退回整改",
    archive: check ? "检查已归档" : "隐患已销号",
  };

  function perform(action: Action) {
    if (blocked || !allowed.includes(action)) return;
    if (action !== "archive" && !note.trim()) return;
    if (action === "execute" && (!dateValid || !countsValid)) return;
    if (action === "submit" && !completionValid) return;
    if (action === "archive" && (!canArchive || !confirm)) return;
    const reported = {
      ...(action === "execute" && counts.problemCount !== "" && { problemCount: Number(counts.problemCount) }),
      ...(action === "execute" && counts.rectifiedCount !== "" && { rectifiedCount: Number(counts.rectifiedCount) }),
      ...(action === "submit" && completedAt && { completedAt }),
    };
    void execute(
      (signal) => updateRecord(role, row, action, note, checkedDate, signal, reported),
      (next) => saved(next, messages[action]),
    );
  }

  if (editing && editable) {
    return (
      <RevisionDialog
        row={row}
        onCloseAutoFocus={onCloseAutoFocus}
        back={() => setEditing(false)}
        saved={saved}
        close={close}
        refresh={() => {
          open({ type: "detail", kind: kindOf(row), id: row.id });
          refresh();
        }}
      />
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <DialogContent
        className="sm:max-w-2xl"
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="flex flex-wrap items-center gap-2">
            {check ? "检查详情" : "隐患详情"}
            <Status row={row} />
          </DialogTitle>
          <DialogDescription>
            #{row.id} · V{row.version}
            {readOnly && " · 只读"}
          </DialogDescription>
        </DialogHeader>
        {editing && !editable && (
          <p role="status" className="text-muted-foreground text-sm">
            已加载最新详情，当前状态无法再修改。
          </p>
        )}
        {readOnly && cancelledInspection(row) && (
          <p className="bg-muted rounded-lg p-3 text-sm">
            原计划已撤销，保留原号和历次修订，不再执行、修改或计入待检查。
          </p>
        )}
        <Summary row={row} enteringResults={executeCheck} />
        {editable && (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            disabled={blocked}
            onClick={() => setEditing(true)}
          >
            <PencilLine />
            {revisionTitle(row)}
          </Button>
        )}
        {check && row.status !== "planned" && (
          <section className="min-w-0 space-y-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[0.8125rem] font-medium">关联隐患{linked.data && `（${linked.data.length}）`}</h3>
              {!readOnly && role === "operator" && row.status === "executed" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => open({ type: "create", kind: "hazards", inspectionId: row.id })}
                >
                  <Plus />
                  登记关联隐患
                </Button>
              )}
            </div>
            {linked.data ? (
              <div className="divide-y">
                {!linked.data.length && <p className="text-muted-foreground text-sm">暂无关联隐患</p>}
                {linked.data.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    disabled={busy}
                    className="hover:bg-muted/50 flex w-full items-center gap-2 py-2 text-left text-sm"
                    onClick={() => open({ type: "detail", kind: "hazards", id: item.id })}
                  >
                    <span className="min-w-0 flex-1 wrap-anywhere">{item.description}</span>
                    <Status row={item} />
                    <ChevronRight className="size-4" />
                  </button>
                ))}
              </div>
            ) : (
              <Pending {...linked} />
            )}
            {Boolean(outstanding) && (
              <p className="text-sm font-medium">还有 {outstanding} 项隐患未销号，全部销号后才可归档检查。</p>
            )}
          </section>
        )}
        {inspectionId?.trim() && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            className="justify-self-start"
            onClick={() => open({ type: "detail", kind: "inspections", id: inspectionId })}
          >
            查看关联检查
            <ChevronRight />
          </Button>
        )}
        <Timeline row={row} expanded={readOnly || undefined} />
        {executeCheck && (
          <div className="@container min-w-0 space-y-2">
            <div className="grid items-start gap-3 @xl:grid-cols-3">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="safety-checked">实际检查日期</Label>
                <Input
                  id="safety-checked"
                  type="date"
                  min="1000-01-01"
                  max={today()}
                  value={checkedDate}
                  onChange={(event) => setCheckedDate(event.target.value)}
                  disabled={blocked}
                  required
                  aria-invalid={!dateValid}
                  aria-describedby={!dateValid ? "safety-date-error" : undefined}
                />
                {!dateValid && (
                  <p id="safety-date-error" role="alert" className="text-destructive text-sm">
                    请填写不晚于今天的检查日期。
                  </p>
                )}
              </div>
              {countFields.map((key) => (
                <div key={key} className="min-w-0 space-y-2">
                  <Label htmlFor={key}>{countLabels[key]}（项，选填）</Label>
                  <Input
                    id={key}
                    inputMode="numeric"
                    value={counts[key]}
                    disabled={blocked}
                    aria-invalid={!validCount(counts[key])}
                    aria-describedby={!validCount(counts[key]) ? "safety-count-error" : "safety-count-hint"}
                    onChange={(event) => setCounts({ ...counts, [key]: event.target.value })}
                  />
                </div>
              ))}
            </div>
            <p id="safety-count-hint" className="text-muted-foreground text-sm">
              自述数量按检查日计入周月报，留空不计，0 表示实报零项。
            </p>
            {!countsValid && (
              <p id="safety-count-error" role="alert" className="text-destructive text-sm">
                数量须为可准确表示的非负整数。
              </p>
            )}
          </div>
        )}
        {submitFix && !check && (
          <div className="min-w-0 space-y-2">
            <Label htmlFor="safety-completed">实际完成时间（北京时间，选填）</Label>
            <Input
              id="safety-completed"
              className="min-w-0"
              type="datetime-local"
              defaultValue={completedAt ?? ""}
              step={1}
              min={`${row.foundDate}T00:00`}
              disabled={blocked}
              aria-invalid={!completionValid}
              aria-describedby={!completionValid ? "safety-completed-error" : undefined}
              onInput={(event) => {
                const input = event.currentTarget;
                setCompletedAt(input.validity.valid ? input.value : null);
              }}
            />
            <p className="text-muted-foreground text-sm">
              按自报完成日计入周月报，仍需复查。{row.status === "returned" && "重提留空仅保留历史。"}
            </p>
            {!completionValid && (
              <p id="safety-completed-error" role="alert" className="text-destructive text-sm">
                请填写发现日开始至当前之间的有效完成时间，或清空此项。
              </p>
            )}
          </div>
        )}
        {(executeCheck || submitFix || canArchive) && (
          <div className="min-w-0 space-y-2">
            <Label htmlFor="safety-note">{canArchive ? "审核意见" : notesLabel}</Label>
            <Textarea
              id="safety-note"
              required={!canArchive}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={blocked || confirm}
              placeholder={canArchive ? reviewHint : undefined}
            />
          </div>
        )}
        <Failure failure={failure} onRefresh={refresh} />
        <DialogFooter>
          {confirm && (
            <p role="status" className="bg-muted w-full rounded-lg p-3 text-sm">
              {check ? "归档后无法再关联新隐患。" : "复查通过并销号后无法继续提交整改。"}
            </p>
          )}
          <Button variant="outline" disabled={busy} onClick={() => (confirm ? setConfirm(false) : close())}>
            {confirm ? "返回核对" : "关闭"}
          </Button>
          {executeCheck && (
            <Button disabled={blocked || !dateValid || !countsValid || !note.trim()} onClick={() => perform("execute")}>
              提交检查结果
            </Button>
          )}
          {submitFix && (
            <Button disabled={blocked || !completionValid || !note.trim()} onClick={() => perform("submit")}>
              {row.status === "returned" ? "重新提交整改" : "提交整改"}
            </Button>
          )}
          {allowed.includes("return") && !confirm && (
            <Button variant="destructive" disabled={blocked || !note.trim()} onClick={() => perform("return")}>
              退回整改
            </Button>
          )}
          {canArchive && (
            <Button disabled={blocked} onClick={() => (confirm ? perform("archive") : setConfirm(true))}>
              {confirm ? `确认${archiveText}` : archiveText}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
