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
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { number } from "@/lib/power";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { Choice } from "../metering/controls";
import { RecordDetails } from "./assessment-dialog";
import { type Assessment, kinds, yuan } from "./assessments";
import { matchesTrace, type RecordTrace, withdrawalBlock, withdrawalRecorded, withdrawalRequest } from "./record-trace";

// 原号查询只合并相同的台账读数。初登快照仅记有无补充材料，原单和附图仍按详情展示。
function matchesInitial({ source, active, withdrawal, initial, record, registration }: RecordTrace) {
  const [first] = record.history;
  const fields = ["stationId", "id", "month", "registeredAt", "itemId", "itemName", "kind", "unit"] as const;
  return (
    source === "manual" &&
    active === true &&
    withdrawal === null &&
    initial?.version === 1 &&
    record.version === 1 &&
    initial.status === "pending" &&
    record.status === initial.status &&
    initial.hasSupplement === Boolean(record.supplement) &&
    fields.every((key) => typeof initial[key] === "string" && initial[key].trim() && initial[key] === record[key]) &&
    Number.isFinite(initial.value) &&
    initial.value === record.value &&
    Number.isSafeInteger(initial.amountFen) &&
    initial.amountFen === record.amountFen &&
    record.history.length === 1 &&
    registration?.action === "register" &&
    registration.version === 1 &&
    registration.role === "operator" &&
    registration.at === record.registeredAt &&
    typeof registration.note === "string" &&
    !!registration.note.trim() &&
    first.action === registration.action &&
    first.version === registration.version &&
    first.role === registration.role &&
    first.at === registration.at &&
    first.note === registration.note
  );
}

export function TraceDetails({
  trace,
  allowItemName,
  eligible = false,
  lookup = false,
}: {
  trace: RecordTrace;
  allowItemName: boolean;
  eligible?: boolean;
  lookup?: boolean;
}) {
  const { record, initial, active, registration, withdrawal } = trace;
  const lookupInitial = lookup && matchesInitial(trace) ? "lookup" : undefined;
  const verifiedInitial = eligible ? "review" : lookupInitial;
  return (
    <div className="space-y-3 text-sm wrap-anywhere">
      {!verifiedInitial && (
        <p>
          {trace.month} · {trace.source === "manual" ? "人工初登" : "来源未核明"} ·{" "}
          {active ? "有效记录" : "已撤回，仅留存，不计入有效汇总"}
        </p>
      )}
      {!verifiedInitial && initial && (
        <p>
          初登原值 V{initial.version}　{initial.itemName} · {number(initial.value)} {initial.unit} ·{" "}
          {kinds[initial.kind]} {yuan(initial.amountFen)} 元
        </p>
      )}
      {!registration && <p>缺少初登记录。</p>}
      {withdrawal && <p>退出版本 V{withdrawal.version}，原号与初登信息保留。</p>}
      <RecordDetails record={record} originalView allowItemName={allowItemName} verifiedInitial={verifiedInitial} />
      {eligible && (
        <div className="bg-destructive/5 border-destructive/40 rounded-md border p-3 text-balance">
          <p>
            撤回后，该站 {trace.month} 的{kinds[record.kind]}有效记录减少一笔，{kinds[record.kind]}合计减少{" "}
            <strong className="font-semibold whitespace-nowrap tabular-nums">{yuan(record.amountFen)} 元</strong>。
          </p>
          <p>明细、年度汇总和导出均不再计入。保留原号，不自动重录。</p>
        </div>
      )}
    </div>
  );
}

type TraceSite = { id: string; name: string; allowItemName: boolean };
type Props = { close: () => void } & (
  | { sites: TraceSite[] }
  | { site: TraceSite; row: Assessment; supportsWithdrawal: boolean; reload: () => void }
);

export function TraceDialog(props: Props) {
  const { station, role } = useStation();
  const [siteId, setSiteId] = useState("sites" in props && props.sites.length === 1 ? props.sites[0].id : station.id);
  const [input, setInput] = useState("");
  const [lookup, setLookup] = useState("");
  const site = "sites" in props ? props.sites.find((s) => s.id === siteId) : props.site;
  const row = "row" in props ? props.row : undefined;
  const id = row?.id ?? lookup;
  const base = site && id ? stationPath(site.id, `assessments/${encodeURIComponent(id)}`) : null;
  const source = useResource<RecordTrace>(role, base ? `${base}/trace` : null);
  const trace = site && source.data && matchesTrace(source.data, site.id, id, row?.month) ? source.data : undefined;
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { busy, execute, failure } = useOperation();
  useScopeChangeNotice(busy || reason ? "请先完成或取消单笔误录核对。" : undefined, { month: true, navigation: true });
  const blocked =
    trace && "row" in props
      ? withdrawalBlock(trace, props.row, role, props.supportsWithdrawal)
      : trace?.withdrawalBlockReason;
  const eligible = row && trace && !blocked;
  const ready = eligible && !!reason.trim() && confirmed && !busy && !failure;
  function save() {
    if (!ready || !trace || !base || !("row" in props)) return;
    const body = withdrawalRequest(trace, reason, confirmed);
    void execute(
      async (signal) => {
        const saved = await jsonRequest<RecordTrace>(role, `${base}/withdraw`, signal, { method: "POST", body });
        if (!withdrawalRecorded(trace, saved, body))
          throw new ApiError("撤回回执尚未核清，请按原号查阅，勿重复提交。", 409);
        return saved;
      },
      (saved) => {
        toast.success(`已撤回 ${saved.month} 的一笔误录`, {
          description: `原号 ${saved.recordId} · V${saved.record.version}，可按原号查询。`,
        });
        props.reload();
      },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg"
        showCloseButton={!busy}
        onInteractOutside={(event) => {
          if (reason) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (reason) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{row ? "核对单笔考核误录" : "考核原号查询"}</DialogTitle>
          <DialogDescription>
            {row
              ? `${site?.name} · ${row.month} · 仅核对所选记录，不处理整组。`
              : "含已撤回记录，不受列表月份和状态限制。"}
          </DialogDescription>
        </DialogHeader>
        {"sites" in props && (
          <form
            className="grid min-w-0 gap-2 text-sm [&_[data-slot=select-trigger]]:w-full"
            onSubmit={(event) => {
              event.preventDefault();
              if (!site || !input.trim()) return;
              if (lookup === input.trim()) source.reload();
              else setLookup(input.trim());
            }}
          >
            <Label htmlFor="trace-site">原电站</Label>
            <Choice
              id="trace-site"
              label="原电站"
              value={siteId}
              options={Object.fromEntries(props.sites.map((s) => [s.id, s.name]))}
              change={(value) => {
                setSiteId(value);
                setLookup("");
              }}
            />
            <Label htmlFor="trace-id">原记录号</Label>
            <div className="flex gap-2">
              <Input
                id="trace-id"
                value={input}
                required
                maxLength={224}
                onChange={(event) => {
                  setInput(event.target.value);
                  setLookup("");
                }}
              />
              <Button type="submit" disabled={!site || !input.trim()}>
                查询
              </Button>
            </div>
          </form>
        )}
        {base && !trace && (
          <Pending
            error={source.data ? "原号、站点或月份与所选记录不符，请重新核对。" : source.error}
            reload={source.reload}
          />
        )}
        {trace && site && (
          <TraceDetails
            trace={trace}
            allowItemName={site.allowItemName}
            eligible={eligible}
            lookup={"sites" in props}
          />
        )}
        {blocked && (
          <p role="status" className="rounded-md border p-3 text-sm">
            {blocked}
          </p>
        )}
        {eligible && trace && (
          <div className="space-y-3 text-sm wrap-anywhere">
            <div className="space-y-2">
              <Label htmlFor="withdrawal-reason">撤回原因（必填）</Label>
              <Textarea
                id="withdrawal-reason"
                maxLength={1000}
                required
                value={reason}
                disabled={busy || !!failure}
                onChange={(event) => {
                  setReason(event.target.value);
                  setConfirmed(false);
                }}
              />
            </div>
            <Label className="items-start leading-snug">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={busy || !!failure || !reason.trim()}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              我已核对金额与汇总影响，确认仅撤回误录 {trace.recordId} · V{trace.record.version}
            </Label>
          </div>
        )}
        <Failure failure={failure} onRefresh={"row" in props ? props.reload : undefined} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={props.close}>
            {eligible ? "取消" : "关闭"}
          </Button>
          {eligible && (
            <Button variant="destructive" disabled={!ready} onClick={save}>
              {busy ? "正在核对…" : "确认撤回此笔"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
