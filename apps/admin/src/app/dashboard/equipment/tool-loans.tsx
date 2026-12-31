import { type FormEvent, useState } from "react";

import { History } from "lucide-react";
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
import { timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { type Tool, type ToolDetail, toolStatuses } from "./records";
import { demoRule, type LoanRow, loanActions, loanRequest, matchesReceipt, validRecords } from "./tool-loan";

export function focusLoanEntry(list: HTMLElement, toolId: string) {
  const rows = list.querySelectorAll<HTMLTableRowElement>("tr[data-tool-id]");
  const row = Array.from(rows).find((item) => item.dataset.toolId === toolId);
  // 归还后可能已到期，保留同件查看入口。筛选移除该行时再回到领还记录。
  const entry = row
    ? (row.querySelector<HTMLButtonElement>("[data-loan-action]") ??
      row.querySelector<HTMLButtonElement>("[data-tool-view]"))
    : list.closest('[role="tabpanel"]')?.querySelector<HTMLButtonElement>("[data-loan-records]");
  resumeTaskFocus(entry ?? list);
}

export function LoanCell({ tool, reload }: { tool: Tool; reload: () => void }) {
  const { role } = useStation();
  const [open, setOpen] = useState(false);
  const { loan } = tool;
  if (!loan) return <td>服务未提供领还状态</td>;
  if (loan.state === "blocked") return <td className="text-muted-foreground text-xs">{loan.reason}</td>;
  const borrowed = loan.state === "borrowed";
  const action = borrowed ? "归还" : "领用";
  return (
    <td>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="max-w-36 wrap-anywhere" title={borrowed ? loan.borrower : undefined}>
          <span className="whitespace-nowrap">{borrowed ? "领用中" : "可领用"}</span>
          {borrowed && ` · ${loan.borrower}`}
        </span>
        {role === "operator" && (
          <Button
            data-loan-action=""
            size="sm"
            variant="outline"
            aria-haspopup="dialog"
            aria-label={`${action} ${tool.code}`}
            onClick={() => setOpen(true)}
          >
            {action}
          </Button>
        )}
      </div>
      {open && <LoanDialog tool={tool} close={() => setOpen(false)} reload={reload} />}
    </td>
  );
}

function LoanDialog({ tool, close, reload }: { tool: Tool; close: () => void; reload: () => void }) {
  const { station, role } = useStation();
  const [borrower, setBorrower] = useState("");
  const [note, setNote] = useState("");
  const { busy, failure, execute } = useOperation();
  const returning = tool.loan?.state === "borrowed" ? tool.loan : undefined;
  const label = returning ? "归还" : "领用";
  const dirty = Boolean(borrower || note);
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty);
  const pendingNotice = dirty ? "有未保存的领还内容，请先处理。" : undefined;
  useScopeChangeNotice(busy ? "领还请求处理中，请稍后核对记录。" : pendingNotice, { navigation: true });
  const disabled = busy || Boolean(failure?.conflict);
  const request = loanRequest(tool, role, station.id, borrower, note);
  function refresh() {
    close();
    reload();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || disabled) return;
    const path = stationPath(station.id, `equipment/tools/${encodeURIComponent(tool.id)}/loans`);
    void execute(
      async (signal) => {
        try {
          const result = await jsonRequest<ToolDetail>(role, path, signal, { method: "POST", body: request });
          if (matchesReceipt(tool, request, result)) return result;
        } catch (error) {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) throw error;
        }
        throw new ApiError("未能核对领还结果，请重新加载并查看领还记录后再操作。", 409);
      },
      (result) => {
        toast.success(`已登记虚构${label}`, { description: `${result.code} · V${result.version}` });
        refresh();
      },
    );
  }
  const dismiss = () => {
    if (!busy) confirmDiscard(close);
  };
  return (
    <>
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) dismiss();
        }}
      >
        <DialogContent showCloseButton={!busy} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{label}工器具</DialogTitle>
            <DialogDescription>{demoRule}</DialogDescription>
          </DialogHeader>
          <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
            <p className="font-medium">
              {tool.name} · {tool.code} · V{tool.version}
            </p>
            <p>{tool.project}</p>
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              <span>台账{toolStatuses[tool.status]}</span>
              {!returning && <span className="whitespace-nowrap">上次校验 {tool.lastCheckDate ?? "未登记"}</span>}
              <span className="whitespace-nowrap">下次校验 {tool.nextCheckDate ?? "未登记"}</span>
            </p>
            {returning && (
              <>
                <p>
                  领用人 {returning.borrower} · {timestamp(returning.borrowedAt)}（东八区）
                </p>
                <p>领用记录号 {returning.loanId}</p>
              </>
            )}
          </div>
          <form className="space-y-4" onSubmit={submit}>
            {!returning && (
              <div className="space-y-2">
                <Label htmlFor="loan-borrower">虚构领用人</Label>
                <Input
                  id="loan-borrower"
                  required
                  maxLength={40}
                  disabled={disabled}
                  value={borrower}
                  onChange={(e) => setBorrower(e.target.value)}
                />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="loan-note">{label}备注（选填）</Label>
              <Textarea
                id="loan-note"
                rows={2}
                maxLength={300}
                disabled={disabled}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <Failure failure={failure} onRefresh={() => confirmDiscard(refresh)} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
                取消
              </Button>
              <Button type="submit" disabled={disabled || !request}>
                {busy ? "核对中…" : `确认${label}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {discardDialog}
    </>
  );
}

export function LoanRecords() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button data-loan-records="" aria-haspopup="dialog" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <History />
        领还记录
      </Button>
      {open && <RecordsDialog close={() => setOpen(false)} />}
    </>
  );
}

function RecordsDialog({ close }: { close: () => void }) {
  const { station, role } = useStation();
  const [keyword, setKeyword] = useState("");
  const [action, setAction] = useState("");
  const query = new URLSearchParams();
  if (keyword.trim()) query.set("q", keyword.trim());
  if (action) query.set("action", action);
  const path = `equipment/tool-loans${query.size ? `?${query}` : ""}`;
  const records = useResource<{ stationId: string; items: LoanRow[] }>(role, stationPath(station.id, path));
  const mismatch = records.data && !validRecords(records.data, station.id, action);
  const rows = mismatch ? undefined : records.data?.items;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>领还记录</DialogTitle>
          <DialogDescription>按领还时的台账资料查询 · 东八区</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_auto_auto]">
          <Input
            type="search"
            className="col-span-full sm:col-auto"
            aria-label="搜索领还记录"
            placeholder="编号、名称、项目部、领用人或领用记录号"
            maxLength={100}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <select
            aria-label="领还动作"
            className="border-input bg-background h-8 rounded-lg border px-2 text-sm"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          >
            <option value="">全部动作</option>
            <option value="borrow">领用</option>
            <option value="return">归还</option>
          </select>
          <Button
            variant="outline"
            disabled={!action && !keyword}
            onClick={() => {
              setKeyword("");
              setAction("");
            }}
          >
            重置
          </Button>
        </div>
        {!rows && (
          <Pending
            error={mismatch ? "领还记录与本站或筛选条件不符，请重试。" : records.error}
            reload={records.reload}
          />
        )}
        {rows && !rows.length && <Empty>{query.size ? "没有符合条件的领还记录" : "本站暂无领还记录"}</Empty>}
        {rows && rows.length > 0 && (
          <>
            <p className="text-muted-foreground text-xs" role="status">
              共 {rows.length} 条操作
            </p>
            <ol className="divide-y text-sm wrap-anywhere">
              {rows.map((row) => (
                <li key={`${row.toolId}/${row.version}`} className="space-y-1 py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      {loanActions[row.action]} · {row.name} · {row.code}
                    </strong>
                    <span className="text-muted-foreground text-xs">
                      {timestamp(row.at)} · V{row.version}
                    </span>
                  </div>
                  <p>
                    领用人 {row.borrower} · {row.project}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    台账{toolStatuses[row.status]} · 下次校验 {row.nextCheckDate ?? "未登记"} · 领用记录号 {row.loanId}
                  </p>
                  {row.note && <p className="whitespace-pre-wrap">{row.note}</p>}
                </li>
              ))}
            </ol>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={records.reload}>
            刷新记录
          </Button>
          <Button variant="outline" onClick={close}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
