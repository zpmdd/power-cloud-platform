import { type RefObject, useId, useState } from "react";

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
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { matchesArchive, statuses, type Ticket, types } from "./archive-filters";
import type { RegistrationView } from "./archive-list";
import {
  type Draft,
  matchesReadback,
  matchesReceipt,
  type Receipt,
  type RegistrationHistory,
  type RegistrationList,
  sameContent,
  sameVersion,
  validHistory,
} from "./registrations";

type Props = {
  view: RegistrationView;
  savedButton: RefObject<HTMLButtonElement | null>;
  projects?: string[];
  close: () => void;
  refresh: () => void;
  openSource: (reference: Pick<Ticket, "id" | "type">, trigger: HTMLButtonElement) => void;
  saved: (receipt: Receipt, list: RegistrationList) => void;
};

export function RegistrationVersions({
  history,
  openSource,
}: {
  history: RegistrationHistory;
  openSource: Props["openSource"];
}) {
  const { current, versions } = history;
  const { type, sourceTicketId } = current;
  const revised = current.version > 1;
  return (
    <div className="space-y-3 text-sm wrap-anywhere">
      <p className="font-medium">
        登记号 {current.registrationId}
        {revised && ` · 当前 V${current.version}`}
      </p>
      <p>
        {types[type]} · 项目部 {current.project ?? "未指定"}
        {revised && ` · 首次登记 ${timestamp(current.registeredAt)}`}
      </p>
      {sourceTicketId ? (
        <div className="flex flex-wrap items-center gap-2">
          原票号 {sourceTicketId}
          <Button
            size="sm"
            variant="outline"
            onClick={(event) => openSource({ id: sourceTicketId, type }, event.currentTarget)}
          >
            查看来源档案（只读）
          </Button>
        </div>
      ) : (
        <p>未关联来源档案</p>
      )}
      <ol className="divide-y border-t">
        {versions.map((entry) => (
          <li key={entry.version} className="space-y-1 py-3 whitespace-pre-wrap">
            <p className="text-muted-foreground text-sm">
              V{entry.version} · {entry.version === 1 ? "登记" : "修订"} · {timestamp(entry.at)} ·{" "}
              {roles[entry.role].name}
            </p>
            <p className="font-medium">{entry.title}</p>
            <p>卷内索引 · {entry.fileRef}</p>
            <p>本地说明 · {entry.note ? entry.note : "未填写"}</p>
            {entry.reason && <p>修订原因 · {entry.reason}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

const selectStyle = "bg-background border-input h-9 w-full min-w-0 rounded-md border px-2 text-sm";

export function restoreRegistrationFocus(
  trigger: HTMLButtonElement,
  savedButton: HTMLButtonElement | null,
  event: Event,
) {
  restoreButtonFocus(trigger, event);
  // 升版会重建清单工具栏。仅在本次保存已核实且原入口不可用时回到登记号。
  if (!savedButton || event.defaultPrevented) return;
  restoreButtonFocus(savedButton, event);
  if (event.defaultPrevented && savedButton.ownerDocument.activeElement === savedButton)
    savedButton.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function RegistrationDialog({ view, savedButton, projects, close, refresh, saved, openSource }: Props) {
  const { station, role } = useStation();
  const formId = useId();
  const row = view.mode === "add" ? undefined : view.row;
  const path = stationPath(station.id, "tickets/local/registrations");
  const detail = useResource<RegistrationHistory>(role, row ? `${path}/${row.registrationId}` : null);
  const history = detail.data;
  const stale =
    row &&
    history !== undefined &&
    (!validHistory(history, station.id, row.registrationId) ||
      !sameVersion(history.versions[history.current.version - row.version], row) ||
      (view.mode === "edit" && history.current.version !== row.version));
  const [confirmed, setConfirmed] = useState<{ history: RegistrationHistory; savedVersion: number } | null>(null);
  const reading = confirmed?.history ?? (view.mode === "view" && !stale ? history : undefined);
  const choices = useResource<Ticket[]>(
    role,
    !row && !confirmed ? stationPath(station.id, "tickets?startDate=0001-01-01") : null,
  );
  const invalidChoices =
    choices.data !== undefined &&
    (!Array.isArray(choices.data) ||
      choices.data.some((item) => !matchesArchive(item, station.id, new URLSearchParams(), false)) ||
      new Set(choices.data.map((item) => item.id)).size !== choices.data.length);
  const [type, setType] = useState<string>(row?.type ?? "");
  const [sourceId, setSourceId] = useState("");
  const [project, setProject] = useState("");
  const [title, setTitle] = useState(row?.title ?? "");
  const [fileRef, setFileRef] = useState(row?.fileRef ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const [reason, setReason] = useState("");
  const candidates = invalidChoices ? undefined : choices.data?.filter((ticket) => ticket.type === type);
  const source = candidates?.find((ticket) => ticket.id === sourceId);
  const { execute, busy, failure } = useOperation();
  const [pending, setPending] = useState<{ requestId: string; receipt?: Receipt } | null>(null);
  const locked = busy || !!pending || !!failure?.conflict;
  const dirty =
    !reading &&
    (type !== (row?.type ?? "") ||
      !!project ||
      !!sourceId ||
      title !== (row?.title ?? "") ||
      fileRef !== (row?.fileRef ?? "") ||
      note !== (row?.note ?? "") ||
      !!reason);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    pending ? "保存结果尚未核清。关闭后请刷新清单核对，避免重复登记。" : "关闭会放弃尚未保存的本地登记内容。",
  );
  useScopeChangeNotice(busy || dirty ? "请先核对两票资料登记或关闭编辑窗口。" : undefined, {
    month: true,
    navigation: true,
  });

  function cancel() {
    if (!busy)
      confirmDiscard(() => {
        if (!confirmed && (stale || pending || failure?.conflict)) refresh();
        close();
      });
  }

  const initialProject = source ? (source.project ?? null) : project || null;
  const invalidRef = /^file:|[/\\]/i.test(trimFormText(fileRef));
  const draft: Draft | undefined =
    type === "work" || type === "operation"
      ? {
          type,
          sourceTicketId: row ? row.sourceTicketId : (source?.id ?? null),
          project: row ? row.project : initialProject,
          title: trimFormText(title),
          fileRef: trimFormText(fileRef),
          note: trimFormText(note),
          reason: trimFormText(reason),
        }
      : undefined;
  const ready =
    role === "operator" &&
    !reading &&
    !busy &&
    !failure?.conflict &&
    draft?.title &&
    draft.fileRef &&
    !invalidRef &&
    (!sourceId || source) &&
    (!row || (history && !stale && draft.reason && !sameContent(row, draft)));

  function save() {
    if (!ready || !draft) return;
    const requestId = pending?.requestId ?? crypto.randomUUID().replaceAll("-", "");
    const fields = { requestId, title: draft.title, fileRef: draft.fileRef, note: draft.note };
    void execute(
      async (signal) => {
        let receipt = pending?.receipt;
        if (!receipt) {
          const change = row
            ? { method: "PUT" as const, body: { ...fields, version: row.version, reason: draft.reason } }
            : {
                method: "POST" as const,
                body: { ...fields, type: draft.type, project: draft.project, sourceTicketId: draft.sourceTicketId },
              };
          try {
            receipt = await jsonRequest<Receipt>(role, row ? `${path}/${row.registrationId}` : path, signal, change);
          } catch (error) {
            if (!signal.aborted && (!(error instanceof ApiError) || error.status >= 500)) setPending({ requestId });
            throw error;
          }
          if (!matchesReceipt(receipt, requestId, station.id, draft, history)) {
            throw new ApiError("回执与本次登记不符，无法确认保存。请关闭后核对清单。", 409);
          }
          setPending({ requestId, receipt });
        }
        const latest = await jsonRequest<RegistrationHistory>(
          role,
          `${path}/${receipt.current.registrationId}`,
          signal,
        );
        const list = await jsonRequest<RegistrationList>(role, path, signal);
        if (!matchesReadback(receipt, latest, list)) throw new ApiError("清单与历版尚未核对一致，请重新核对。", 502);
        return { receipt, latest, list };
      },
      ({ receipt, latest, list }) => {
        setConfirmed({ history: latest, savedVersion: receipt.savedVersion });
        saved(receipt, list);
      },
    );
  }

  const editing = !reading && !stale && (!row || !!history);
  const formTitle = row ? "修改本地两票资料登记" : "新增本地两票资料登记";
  let saveLabel = "保存";
  if (pending) saveLabel = pending.receipt ? "只读核对结果" : "用原请求重试";
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && cancel()}>
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
          showCloseButton={!busy}
          onCloseAutoFocus={(event) =>
            restoreRegistrationFocus(view.trigger, confirmed ? savedButton.current : null, event)
          }
        >
          <DialogHeader>
            <DialogTitle>{reading || view.mode === "view" ? "本地两票资料历版" : formTitle}</DialogTitle>
            <DialogDescription>
              {station.name} ·{" "}
              {reading || view.mode === "view" ? "虚构登记 · 东八区" : "仅登记虚构资料，不改来源票、原件或作业许可。"}
            </DialogDescription>
          </DialogHeader>
          {confirmed && (
            <p
              ref={resumeTaskFocus}
              tabIndex={-1}
              role="status"
              className="focus-visible:outline-ring text-(--series-primary) focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              已核对本次保存 V{confirmed.savedVersion} · 当前 V{confirmed.history.current.version}
            </p>
          )}
          {reading && <RegistrationVersions history={reading} openSource={openSource} />}
          {stale && <p role="alert">登记号、版本或内容与清单不符。请关闭后在刷新结果中重新选择。</p>}
          {row && !stale && !history && <Pending {...detail} />}
          {editing && (
            <form
              id={formId}
              onSubmit={(event) => {
                event.preventDefault();
                save();
              }}
            >
              <fieldset disabled={locked} className="grid min-w-0 gap-3 text-sm [&_input]:h-9">
                {row ? (
                  <div className="bg-muted space-y-1 rounded-md p-3 wrap-anywhere">
                    <p>
                      登记号 {row.registrationId} · V{row.version}
                    </p>
                    <p>
                      {types[row.type]} · 项目部 {row.project ?? "未指定"} · 原票号 {row.sourceTicketId ?? "未关联"}
                    </p>
                    <p>修订保留原版，票种、原票号和项目部不变。</p>
                  </div>
                ) : (
                  <>
                    <label className="grid min-w-0 gap-1">
                      票种大类
                      <select
                        className={selectStyle}
                        required
                        value={type}
                        onChange={(event) => {
                          setType(event.target.value);
                          setSourceId("");
                        }}
                      >
                        <option value="">请选择票种</option>
                        {Object.entries(types).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1">
                      本站来源档案（可选）
                      <select
                        className={selectStyle}
                        disabled={!type || !candidates?.length}
                        value={sourceId}
                        onChange={(event) => setSourceId(event.target.value)}
                      >
                        <option value="">不关联来源</option>
                        {candidates?.map((ticket) => (
                          <option key={ticket.id} value={ticket.id}>
                            {ticket.id} · {ticket.title} · {ticket.status && statuses[ticket.status]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!candidates && (
                      <p role="status">
                        {invalidChoices || choices.error
                          ? "来源档案暂不可用。可独立登记，或关闭后重试。"
                          : "正在读取本站来源档案…"}
                      </p>
                    )}
                    {type && candidates?.length === 0 && <p>本站该票种暂无来源，可独立登记。</p>}
                    {source ? (
                      <p className="wrap-anywhere">
                        {source.id} · {source.status && statuses[source.status]} · 来源项目部{" "}
                        {source.project ?? "未记录"}
                      </p>
                    ) : (
                      <label className="grid min-w-0 gap-1">
                        项目部（可选）
                        <select
                          className={selectStyle}
                          value={project}
                          disabled={!projects?.length}
                          onChange={(event) => setProject(event.target.value)}
                        >
                          <option value="">不指定项目部</option>
                          {projects?.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
                <label className="grid gap-1" htmlFor={`${formId}-title`}>
                  资料题名
                  <Input
                    id={`${formId}-title`}
                    required
                    value={title}
                    maxLength={120}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </label>
                <label className="grid gap-1" htmlFor={`${formId}-ref`}>
                  卷内索引
                  <Input
                    id={`${formId}-ref`}
                    required
                    value={fileRef}
                    aria-invalid={invalidRef}
                    maxLength={80}
                    placeholder="例如：虚构乙卷 · 第 03 件"
                    onChange={(event) => setFileRef(event.target.value)}
                  />
                </label>
                {invalidRef && (
                  <p className="text-destructive text-sm" role="alert">
                    请填写卷内位置文字，不能含斜杠、反斜杠或以 file: 开头。
                  </p>
                )}
                <label className="grid gap-1" htmlFor={`${formId}-note`}>
                  本地说明（可选）
                  <Textarea
                    id={`${formId}-note`}
                    value={note}
                    maxLength={500}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
                {row && (
                  <label className="grid gap-1" htmlFor={`${formId}-reason`}>
                    修订原因（必填）
                    <Textarea
                      id={`${formId}-reason`}
                      required
                      value={reason}
                      maxLength={500}
                      onChange={(event) => setReason(event.target.value)}
                    />
                  </label>
                )}
              </fieldset>
            </form>
          )}
          <Failure failure={failure} />
          {failure?.conflict && <p>请关闭后核对最新版本再操作。</p>}
          {pending && !busy && !confirmed && (
            <p role="status">保存结果待核对，请勿重复登记。{pending.receipt?.current.registrationId}</p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={cancel}>
              {editing ? "取消" : "关闭"}
            </Button>
            {editing && (
              <Button type="submit" form={formId} disabled={!ready}>
                {busy ? "正在核对…" : saveLabel}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {discardDialog}
    </>
  );
}
