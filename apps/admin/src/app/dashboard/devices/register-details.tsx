import { useState } from "react";

import { History, Paperclip, PencilLine } from "lucide-react";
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
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";
import { trimFormText } from "@/lib/service-text";

import { type CatalogDevice, validConfirmation } from "../_components/asset-model";
import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { focusDirectoryTitle } from "../organization/directory-actions";
import { RegisterAttachments } from "./register-attachments";
import { RegisterModel } from "./register-model";
import {
  capacityText,
  type Operating,
  operatingRevision,
  runStates,
  sameOperating,
  unrecorded,
  validOperating,
  validStoppedOn,
} from "./register-operating";
import { type RegisterRow, sameConfirmation } from "./registration";

export type { RegisterRow } from "./registration";

type Revision = RegisterRow & { at: string; role: Role; batchId: string | null };

export function RegisterFields({
  row,
  history = false,
  showStoppedOn = history,
}: {
  row: RegisterRow;
  history?: boolean;
  showStoppedOn?: boolean;
}) {
  const saved = row.modelConfirmation;
  return (
    <dl className="space-y-2 text-sm">
      {[
        ["内部资产编号", row.assetCode],
        ["投运日期", row.commissionedAt],
        ["登记日期", row.registeredAt],
        ["运维单位", row.organization],
        ...(history
          ? [
              ["登记容量/数量", capacityText(row.operating ?? unrecorded) || "未登记"],
              ["运行状态（台账）", row.operating?.runState ?? unrecorded.runState],
            ]
          : []),
        ...(showStoppedOn && row.operating?.runState === "停运"
          ? [["停运日期", row.operating.stoppedOn ?? "未记录"]]
          : []),
        ["备注", row.note],
      ].map(([term, value]) => (
        <div key={term} className="flex justify-between gap-3">
          <dt className="text-muted-foreground shrink-0">{term}</dt>
          <dd className="text-right [overflow-wrap:anywhere] whitespace-pre-wrap">{value ? value : "—"}</dd>
        </div>
      ))}
      {saved !== undefined && (
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground shrink-0">已登记型号</dt>
          <dd className="min-w-0 text-right [overflow-wrap:anywhere]">
            {validConfirmation(saved, row.version) ? (
              <>
                <span className="font-medium">
                  {saved.model} · {saved.type}
                </span>
                <p>{saved.manufacturer}</p>
                <p className="text-muted-foreground text-sm">
                  设置 V{saved.settingVersion} · 台账 V{saved.registerVersion} 确认
                  <br />
                  {timestamp(saved.at)} · {roles[saved.role].name}
                </p>
              </>
            ) : (
              "记录不完整，请核对历史"
            )}
          </dd>
        </div>
      )}
    </dl>
  );
}

function revisionSource(entry: Revision) {
  if (entry.batchId) return "批量导入";
  const saved = entry.modelConfirmation;
  return validConfirmation(saved, entry.version) && saved.registerVersion === entry.version
    ? "确认登记型号"
    : "单笔修订";
}

function RevisionHistory({ id }: { id: string }) {
  const { station, role } = useStation();
  const history = useResource<Revision[]>(
    role,
    stationPath(station.id, `assets/register/${encodeURIComponent(id)}/history`),
  );
  if (!history.data) return <Pending {...history} />;
  if (
    history.data.some((entry) => entry.stationId !== station.id || entry.id !== id || !validOperating(entry.operating))
  ) {
    return <Pending error="修订记录与本站设备不匹配" reload={history.reload} />;
  }
  if (!history.data.length) return <Empty>该设备暂无台账修订记录</Empty>;
  return (
    <ol className="divide-y">
      {history.data.map((entry) => (
        <li key={entry.version} className="space-y-3 py-3 first:pt-0">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold text-(--series-primary)">V{entry.version}</span>
            {timestamp(entry.at)} · {roles[entry.role].name} · {revisionSource(entry)}
          </div>
          {entry.batchId && <p className="text-muted-foreground text-sm wrap-anywhere">批次 {entry.batchId}</p>}
          <RegisterFields row={entry} history />
        </li>
      ))}
    </ol>
  );
}

export function RegisterEdit({ row, close, reload }: { row: RegisterRow; close: () => void; reload: () => void }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const [review, setReview] = useState(false);
  const [assetCode, setCode] = useState(row.assetCode);
  const [organization, setOrganization] = useState(row.organization);
  const [commissionedAt, setCommissioned] = useState(row.commissionedAt ?? "");
  const [registeredAt, setRegistered] = useState(row.registeredAt ?? "");
  const [note, setNote] = useState(row.note);
  const initial = row.operating ?? unrecorded;
  const [rated, setRated] = useState(initial.rated);
  const [quantity, setQuantity] = useState(initial.quantity?.toString() ?? "");
  const [runState, setRunState] = useState(initial.runState);
  const [stoppedOn, setStoppedOn] = useState(initial.stoppedOn ?? "");
  const operating = operatingRevision(initial, {
    rated: trimFormText(rated),
    quantity: quantity ? Number(quantity) : null,
    runState,
    stoppedOn,
  });
  const stoppedOnRequired = operating?.runState === "停运";
  const body = {
    version: row.version,
    assetCode: assetCode.trim(),
    commissionedAt: commissionedAt || null,
    registeredAt: registeredAt || null,
    organization: organization.trim(),
    note: note.trim(),
  };
  const changed = !!operating || (Object.keys(body) as (keyof typeof body)[]).some((key) => body[key] !== row[key]);
  const needsReview = Boolean(failure?.conflict);
  const dirty = changed || needsReview;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    needsReview
      ? "请先核对修订记录。继续将放弃本次输入并重新读取台账，不会撤销已写入的资料。"
      : `将放弃设备 ${row.id} 尚未保存的台账修改。`,
  );
  useScopeChangeNotice(dirty || busy ? "请先完成台账修订或取消本次修改。" : undefined, { navigation: true });
  const canSave =
    role === "operator" &&
    row.stationId === station.id &&
    changed &&
    body.assetCode &&
    (!stoppedOnRequired || validStoppedOn(stoppedOn)) &&
    !busy &&
    !needsReview;
  const refresh = () => {
    close();
    reload();
  };
  function dismiss() {
    if (!busy) confirmDiscard(needsReview ? refresh : close);
  }

  async function save(signal: AbortSignal) {
    try {
      const updated = await jsonRequest<RegisterRow | null>(
        role,
        stationPath(station.id, `assets/register/${encodeURIComponent(row.id)}`),
        signal,
        { method: "PUT", body: operating ? { ...body, operating } : body },
      );
      if (
        updated?.stationId === station.id &&
        updated.id === row.id &&
        updated.version === body.version + 1 &&
        updated.assetCode === body.assetCode &&
        updated.commissionedAt === body.commissionedAt &&
        updated.registeredAt === body.registeredAt &&
        updated.organization === body.organization &&
        updated.note === body.note &&
        sameOperating(operating ?? row.operating, updated.operating) &&
        sameConfirmation(row, updated)
      ) {
        return updated;
      }
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408)
      )
        throw error;
    }
    // 请求中断时无法判断服务是否已写入，与回执不匹配一样，核对后再重新加载。
    throw new ApiError("无法确认修订结果，请先核对修订记录，避免重复保存。", 409);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>修订台账资料</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {row.id} · V{row.version}
            <span className="block">仅填虚构资料，勿填真实人员或现场地址。</span>
          </DialogDescription>
        </DialogHeader>
        <form
          id="edit-register"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            void execute(save, (updated) => {
              toast.success(`${row.id} 台账已更新至 V${updated.version}`);
              refresh();
            });
          }}
        >
          <fieldset disabled={busy || needsReview} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="asset-code">内部资产编号（必填）</Label>
              <Input
                id="asset-code"
                aria-describedby="asset-code-hint"
                required
                maxLength={64}
                value={assetCode}
                onChange={(event) => setCode(event.target.value)}
              />
              <p id="asset-code-hint" className="text-muted-foreground text-sm">
                本站接入设备中唯一，不区分大小写。
              </p>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="commissioned">投运日期</Label>
              <Input
                id="commissioned"
                type="date"
                max="9999-12-31"
                value={commissionedAt}
                onChange={(event) => setCommissioned(event.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="registered">登记日期</Label>
              <Input
                id="registered"
                type="date"
                max="9999-12-31"
                value={registeredAt}
                onChange={(event) => setRegistered(event.target.value)}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="organization">运维单位</Label>
              <Input
                id="organization"
                maxLength={80}
                value={organization}
                onChange={(event) => setOrganization(event.target.value)}
              />
            </div>
            <fieldset className="grid min-w-0 gap-4 rounded-lg border p-3 sm:col-span-2 sm:grid-cols-2">
              <legend className="px-1 text-sm font-medium">运行资料</legend>
              <div className="space-y-2">
                <Label htmlFor="register-rated">额定容量（含单位）</Label>
                <Input
                  id="register-rated"
                  value={rated}
                  maxLength={32}
                  placeholder="如 20 MVA 或 50 kW"
                  onChange={(event) => setRated(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="register-quantity">数量（台）</Label>
                <Input
                  id="register-quantity"
                  inputMode="numeric"
                  pattern="[1-9][0-9]{0,8}"
                  maxLength={9}
                  title="请填写正整数，最多 9 位"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </div>
              <div className={runState === "停运" ? "min-w-0 space-y-2" : "space-y-2 sm:col-span-2"}>
                <Label htmlFor="register-run-state">运行状态</Label>
                <Select
                  value={runState}
                  disabled={busy || needsReview}
                  onValueChange={(value: Operating["runState"]) => {
                    setRunState(value);
                    if (value !== "停运") setStoppedOn("");
                  }}
                >
                  <SelectTrigger id="register-run-state" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {runStates.map((state) => (
                      <SelectItem key={state} value={state}>
                        {state}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {runState === "停运" && (
                <div className="min-w-0 space-y-2">
                  <Label htmlFor="register-stopped-on">停运日期{stoppedOnRequired && "（必填）"}</Label>
                  <Input
                    id="register-stopped-on"
                    type="date"
                    required={stoppedOnRequired}
                    min="0001-01-01"
                    max="9999-12-31"
                    value={stoppedOn}
                    onChange={(event) => setStoppedOn(event.target.value)}
                  />
                  {initial.runState === "停运" && !initial.stoppedOn && (
                    <p className="text-muted-foreground text-sm">
                      原日期未记录。仅改基础资料可留空，修改运行资料须补填。
                    </p>
                  )}
                </div>
              )}
              <p className="text-muted-foreground text-sm leading-relaxed sm:col-span-2">
                {operating &&
                  ((initial.rated && !operating.rated) || (initial.quantity !== null && operating.quantity === null)) &&
                  "保存将清除留空的容量或数量。"}
                运行状态仅作登记，不改变设备或投运状态。
              </p>
            </fieldset>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="register-note">备注（最多 300 字）</Label>
              <Textarea
                id="register-note"
                rows={3}
                maxLength={300}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </fieldset>
        </form>
        <Failure failure={failure} onRefresh={dismiss} />
        <DialogFooter>
          {needsReview && (
            <Button type="button" variant="outline" aria-haspopup="dialog" onClick={() => setReview(true)}>
              核对修订记录
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            取消
          </Button>
          <Button type="submit" form="edit-register" disabled={!canSave}>
            {busy ? "保存中…" : "保存修订"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {review && <RegisterHistory row={row} close={() => setReview(false)} />}
      {discardDialog}
    </Dialog>
  );
}

export function RegisterDetails({
  row,
  device,
  select,
  edit,
  reload,
}: {
  row: RegisterRow;
  device: CatalogDevice;
  select: (id: string) => void;
  edit: () => void;
  reload: () => void;
}) {
  const { station, role, username } = useStation();
  const [history, setHistory] = useState(false);
  const [attachments, setAttachments] = useState(false);
  const matches =
    row.id === device.id && row.stationId === station.id && Number.isSafeInteger(row.version) && row.version > 0;
  return (
    <section className="space-y-3 border-b p-4 in-data-[slot=dialog-content]:px-0 @xl:p-5" aria-label="台账资料">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">台账资料</h3>
        <span className="text-muted-foreground text-sm">V{row.version}</span>
      </div>
      <RegisterFields row={row} showStoppedOn />
      <RegisterModel
        row={row}
        device={device}
        select={() => select(row.id)}
        reload={reload}
        review={() => setHistory(true)}
      />
      <div className="flex flex-wrap gap-2">
        {role === "operator" && (
          <Button
            size="sm"
            aria-haspopup="dialog"
            onClick={() => {
              // 首行可能是自动选中的，固定编号后再打开，避免厂家资料返回时首行变化。
              select(row.id);
              edit();
            }}
          >
            <PencilLine />
            修订资料
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          onClick={() => {
            select(row.id);
            setHistory(true);
          }}
        >
          <History />
          修订记录
        </Button>
        <Button
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          disabled={!matches}
          onClick={() => {
            select(row.id);
            setAttachments(true);
          }}
        >
          <Paperclip />
          补充资料
        </Button>
      </div>
      {attachments && matches && (
        <RegisterAttachments
          key={JSON.stringify([username, role, station.id, row.id, row.version])}
          row={row}
          close={() => setAttachments(false)}
          reload={reload}
        />
      )}
      {history && <RegisterHistory row={row} close={() => setHistory(false)} />}
    </section>
  );
}

function RegisterHistory({ row, close }: { row: RegisterRow; close: () => void }) {
  const { station } = useStation();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" onOpenAutoFocus={focusDirectoryTitle}>
        <DialogHeader>
          <DialogTitle tabIndex={-1}>台账修订记录</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {row.id}
          </DialogDescription>
        </DialogHeader>
        <RevisionHistory id={row.id} />
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
