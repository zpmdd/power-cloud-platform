import { useState } from "react";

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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import { monthLabel, number, roles, timestamp } from "@/lib/power";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import {
  type Detail,
  type Item,
  kinds,
  matchesReport,
  type Original,
  parseFen,
  progressLabels,
  type Report,
  type Supplement,
  statuses,
  yuan,
} from "./assessments";
import { newOriginalGroup } from "./group-progress";
import { originalForService, validOriginal } from "./original";
import { OriginalDetails, OriginalFields } from "./original-fields";
import { Attachment, SupplementFields } from "./supplement";

export type Selection = (
  | { items: Item[]; supportsSupplement?: boolean }
  | { id: string; month: string; version: number; hasOriginal: boolean; originalView?: boolean }
) & {
  supportsOriginal?: boolean;
  supportsOriginalItemName?: boolean;
  supportsGroupProgress?: boolean;
  supportsGroupBasis?: boolean;
};
const actions = { register: "登记", original: "补登原单", confirm: "确认处理", withdraw: "撤回误录" };

function originalBlock(selection: Extract<Selection, { id: string }>, record: Detail) {
  if (record.status === "confirmed") return "该笔已确认，资料只读。";
  if (record.supplement?.original || record.original) return "该笔已有原单，缺项也不能重复补登。";
  if (!selection.supportsOriginal) return "当前服务不支持补登原单。";
  if (
    selection.hasOriginal ||
    record.status !== "pending" ||
    selection.version !== record.version ||
    !Number.isSafeInteger(record.version) ||
    record.version < 1
  )
    return "列表和该笔资料已不一致，请刷新后核对。";
}

export function RecordDetails({
  record,
  originalView,
  allowItemName,
  verifiedInitial,
}: {
  record: Detail;
  originalView?: boolean;
  allowItemName: boolean;
  verifiedInitial?: "review" | "lookup";
}) {
  const original = record.supplement?.original && originalForService(record.supplement.original, allowItemName);
  const withdrawn = record.history.some((event) => event.action === "withdraw");
  return (
    <div className="space-y-4">
      {verifiedInitial ? (
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm wrap-anywhere">
          <span>记录号　{record.id}</span>
          {verifiedInitial === "lookup" && <span className="whitespace-nowrap tabular-nums">{record.month}</span>}
          <span className="whitespace-nowrap">人工初登原值 V{record.version}</span>
          <span className="whitespace-nowrap">有效记录</span>
        </p>
      ) : (
        <p className="text-sm wrap-anywhere">
          记录号　{record.id} · V{record.version}
        </p>
      )}
      <dl className="bg-muted/60 grid grid-cols-2 gap-3 rounded-lg p-3 text-sm wrap-anywhere tabular-nums">
        {[
          [original?.itemName ? "台账考核项" : "考核项", record.itemName],
          ["考核值", `${number(record.value)} ${record.unit}`],
          [`${kinds[record.kind]}金额`, `${yuan(record.amountFen)} 元`],
          [withdrawn ? "撤回前阶段" : "逐笔状态", statuses[record.status]],
        ].map(([title, value]) => (
          <div key={title}>
            <dt className="text-muted-foreground">{title}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {record.supplement && (
        <div className="space-y-2 text-sm wrap-anywhere">
          {original && (
            <>
              <OriginalDetails data={original} />
              <p>考核状态（整组）　{record.groupProgress ? progressLabels[record.groupProgress.status] : "未登记"}</p>
            </>
          )}
          <p>单价（元）　{record.supplement.unitPrice ?? "未提供"}</p>
          <p className="whitespace-pre-wrap">备注　{record.supplement.remark ?? "未提供"}</p>
          <div className="flex items-center gap-2">
            附件
            <Attachment
              image={record.supplement.attachment}
              item={originalView && original?.itemName ? original.itemName : record.itemName}
            />
          </div>
        </div>
      )}
      <div>
        <h3 className="font-medium">处理记录</h3>
        <ol className="divide-y">
          {record.history.map((event) => (
            <li key={event.version} className="space-y-1.5 py-3 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-(--series-primary)">{actions[event.action]}</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {roles[event.role].name} · {timestamp(event.at)} · V{event.version}
                </span>
              </div>
              <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{event.note}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function AssessmentDialog({
  selection,
  close,
  refresh,
  target,
  onCloseAutoFocus,
}: {
  selection: Selection;
  onCloseAutoFocus?: (event: Event) => void;
  target?: { id: string; name: string; month: string };
  close: () => void;
  refresh: () => void;
}) {
  const current = useStation();
  const { role } = current;
  const station = target ?? current.station;
  const month = "month" in selection ? selection.month : (target?.month ?? current.month);
  const base = stationPath(station.id, "assessments");
  const path = "id" in selection ? `${base}/${encodeURIComponent(selection.id)}` : null;
  const detail = useResource<Detail>(role, path);
  const { busy, failure, execute } = useOperation();
  const [itemId, setItemId] = useState("");
  const [kind, setKind] = useState("");
  const [value, setValue] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  const [supplement, setSupplement] = useState<Supplement>({});
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<Original>({ unit: "" });
  const allowItemName = selection.supportsOriginalItemName === true;
  const original = originalForService(draft, allowItemName);
  const [include, setInclude] = useState(false);
  const [progress, setProgress] = useState("keep");
  const register = "items" in selection && role === "operator";
  const validRecord =
    "id" in selection &&
    detail.data?.stationId === station.id &&
    detail.data.id === selection.id &&
    detail.data.month === selection.month &&
    !detail.data.history.some((event) => event.action === "withdraw");
  const confirm = validRecord && detail.data?.status === "pending" && role === "reviewer";
  const blocked = validRecord && detail.data && originalBlock(selection, detail.data);
  const attach = validRecord && role === "operator" && !blocked;
  const withOriginal = attach || include;
  const initialOption = withOriginal && selection.supportsGroupProgress && !!original.unit;
  const monthQuery = new URLSearchParams({ month });
  const lookup = useResource<Report>(
    role,
    initialOption && selection.supportsGroupBasis && original.reference ? `${base}?${monthQuery}` : null,
  );
  const fullMonth =
    lookup.data &&
    matchesReport(lookup.data, station.id, monthQuery, false) &&
    lookup.data.supportsGroupBasis &&
    lookup.data.groupBases
      ? lookup.data
      : undefined;
  const canInitialize = initialOption && newOriginalGroup(original, fullMonth);
  const setInitial = canInitialize && progress !== "keep";
  const changedOriginal = Object.values(original).some(Boolean) || setInitial;
  useScopeChangeNotice(
    changedOriginal ||
      busy ||
      reading ||
      note ||
      itemId ||
      kind ||
      amount ||
      value ||
      Object.values(supplement).some(Boolean)
      ? "请先保存或取消考核登记。"
      : undefined,
    { navigation: true, month: true },
  );
  const amountFen = parseFen(amount);
  const validValue = /^[1-9]\d{0,8}$/.test(value);
  const validEntry = register && itemId && kind && validValue && amountFen !== null;
  const ready =
    !reading &&
    (validEntry || confirm || attach) &&
    (!withOriginal || validOriginal(original)) &&
    Boolean(note.trim()) &&
    !busy &&
    !failure?.conflict;
  const submitLabel = attach ? "补登原单" : "保存登记";
  const actionLabel = confirm ? "确认处理" : submitLabel;
  const writing = register || confirm || attach;
  const item = register ? selection.items.find((option) => option.id === itemId) : undefined;
  function refreshList() {
    close();
    refresh();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="wrap-anywhere sm:max-w-2xl [&_label]:leading-snug"
        onCloseAutoFocus={onCloseAutoFocus}
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>
            {register ? "登记奖惩" : "考核明细"}
            {!register && writing && ` · ${actionLabel}`}
          </DialogTitle>
          <DialogDescription>
            {station.name} · {monthLabel(month)}
            {register && " · 登记后待处理，不参与结算"}
          </DialogDescription>
        </DialogHeader>
        {path && !detail.data && <Pending {...detail} />}
        {detail.data &&
          (validRecord ? (
            <>
              <RecordDetails record={detail.data} originalView={selection.originalView} allowItemName={allowItemName} />
              {role === "operator" && blocked && <p className="text-muted-foreground text-sm">{blocked}</p>}
            </>
          ) : (
            <Pending error="记录已退出或与当前选择不符，请刷新列表或按原号查询。" reload={refreshList} />
          ))}
        {writing && (
          <form
            id="assessment-write"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready) return;
              const material = include ? { ...supplement, original } : supplement;
              const initial = setInitial ? { groupStatus: progress } : {};
              const body = register
                ? {
                    ...initial,
                    month,
                    itemId,
                    kind,
                    value: Number(value),
                    amountFen,
                    note: note.trim(),
                    ...(selection.supportsSupplement && Object.values(material).some(Boolean)
                      ? { supplement: material }
                      : {}),
                  }
                : {
                    ...initial,
                    version: detail.data?.version,
                    note: note.trim(),
                    ...(attach ? { recordId: detail.data?.id, original } : {}),
                  };
              void execute(
                async (signal) => {
                  const saved = await jsonRequest<Detail>(role, confirm ? `${path}/confirm` : base, signal, {
                    method: "POST",
                    body,
                  });
                  if (withOriginal) {
                    const copy = saved.supplement?.original;
                    const entry = Array.isArray(saved.history) ? saved.history.at(-1) : undefined;
                    if (
                      !copy ||
                      (setInitial &&
                        (!isSnapshot(saved.groupProgress?.id) || saved.groupProgress?.status !== progress)) ||
                      saved.stationId !== station.id ||
                      saved.month !== month ||
                      !saved.id ||
                      saved.status !== "pending" ||
                      saved.version !== ("id" in selection ? selection.version + 1 : 1) ||
                      entry?.version !== saved.version ||
                      entry.action !== (attach ? "original" : "register") ||
                      entry.note !== note.trim() ||
                      entry.role !== role ||
                      ("id" in selection &&
                        (selection.id !== saved.id ||
                          saved.itemId !== detail.data?.itemId ||
                          saved.value !== detail.data?.value ||
                          saved.amountFen !== detail.data?.amountFen ||
                          saved.kind !== detail.data?.kind)) ||
                      (Object.keys(original) as (keyof Original)[]).some((key) => copy[key] !== original[key])
                    )
                      throw new ApiError("原单回执不符，请刷新后核对。", 409);
                  }
                  return saved;
                },
                (saved) => {
                  if (register || attach) close();
                  else detail.replace(saved);
                  refresh();
                  toast.success(confirm ? "已确认处理" : "已登记，待审核员确认", {
                    description: `${saved.itemName} · 台账${kinds[saved.kind]} ${yuan(saved.amountFen)} 元`,
                  });
                },
              );
            }}
          >
            {register && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor="assessment-item">考核项</Label>
                    <Select required disabled={busy} value={itemId} onValueChange={setItemId}>
                      <SelectTrigger id="assessment-item" className="w-full" title={item?.name}>
                        <SelectValue placeholder="选择考核项" />
                      </SelectTrigger>
                      <SelectContent position="popper" className="max-w-[calc(100vw-1rem)] wrap-anywhere">
                        {selection.items.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="assessment-kind">奖惩类型</Label>
                    <Select required disabled={busy} value={kind} onValueChange={setKind}>
                      <SelectTrigger id="assessment-kind" className="w-full">
                        <SelectValue placeholder="选择类型" />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {Object.entries(kinds).map(([key, name]) => (
                          <SelectItem key={key} value={key}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="assessment-value">台账考核值{item && `（${item.unit}）`}</Label>
                    <Input
                      id="assessment-value"
                      required
                      disabled={busy}
                      inputMode="numeric"
                      value={value}
                      placeholder="输入正整数"
                      aria-invalid={Boolean(value) && !validValue}
                      aria-describedby={value && !validValue ? "assessment-value-error" : undefined}
                      onChange={(event) => setValue(event.target.value)}
                    />
                    {value && !validValue && (
                      <p id="assessment-value-error" className="text-destructive text-sm">
                        请输入 1 至 999,999,999 的整数。
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="assessment-amount">台账金额（元）</Label>
                    <Input
                      id="assessment-amount"
                      required
                      disabled={busy}
                      inputMode="decimal"
                      value={amount}
                      placeholder="0.01 至 9,999,999.99"
                      aria-invalid={Boolean(amount) && amountFen === null}
                      aria-describedby={amount ? "assessment-amount-hint" : undefined}
                      onChange={(event) => setAmount(event.target.value)}
                    />
                    {amount && (
                      <p
                        id="assessment-amount-hint"
                        className={amountFen === null ? "text-destructive text-sm" : "text-muted-foreground text-sm"}
                      >
                        {amountFen === null
                          ? "请输入 0.01 至 9,999,999.99 元，最多两位小数。"
                          : `${number(amountFen)} 分`}
                      </p>
                    )}
                  </div>
                </div>
                {selection.supportsSupplement && selection.supportsOriginal && (
                  <Label>
                    <input
                      type="checkbox"
                      checked={include}
                      disabled={busy || reading}
                      onChange={(e) => {
                        setInclude(e.target.checked);
                        setProgress("keep");
                        if (!e.target.checked) setDraft(originalForService(draft, false));
                      }}
                    />
                    同时登记原单（单独保存）
                  </Label>
                )}
                {selection.supportsSupplement && (
                  <SupplementFields
                    value={supplement}
                    change={setSupplement}
                    disabled={busy || reading}
                    lock={setReading}
                  />
                )}
              </>
            )}
            {attach && (
              <p className="text-muted-foreground text-sm">仅可补登一次，保留台账数值、单价和附件，记录仍待处理。</p>
            )}
            {withOriginal && (
              <OriginalFields
                data={original}
                allowItemName={allowItemName}
                change={(next) => {
                  if (next.reference !== draft.reference || next.unit !== draft.unit) setProgress("keep");
                  setDraft(next);
                }}
                disabled={busy || reading}
              />
            )}
            {initialOption && !canInitialize && (
              <p role="status" className="text-muted-foreground text-sm">
                {fullMonth ? "已有原单组，沿用原进度。" : "尚未核清原月组依据，仅保留原进度。"}
              </p>
            )}
            {canInitialize && (
              <div className="space-y-2">
                <Label htmlFor="assessment-progress">新原单组初始进度（选填）</Label>
                <Select value={progress} onValueChange={setProgress} disabled={busy || reading}>
                  <SelectTrigger id="assessment-progress" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="keep">保留原进度，未登记则留空</SelectItem>
                    {Object.entries(progressLabels).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {setInitial && <p className="text-muted-foreground text-sm">进度原因取自登记说明，不改变逐笔状态。</p>}
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="assessment-note">{confirm ? "处理意见" : "登记说明"}</Label>
              <Textarea
                id="assessment-note"
                required
                maxLength={1000}
                disabled={busy}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {confirm && <p className="text-sm font-medium">确认后该笔不可重复处理或补登原单。</p>}
            <Failure failure={failure} onRefresh={refreshList} />
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {register ? "取消" : "关闭"}
          </Button>
          {writing && (
            <Button type="submit" disabled={!ready} form="assessment-write">
              {busy ? "正在保存…" : actionLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
