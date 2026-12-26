import { useRef, useState } from "react";

import { ArrowLeft, ChevronDown, Download, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation, useResource } from "@/hooks/use-resource";
import { roles, timestamp } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { Empty, Failure, Pending } from "../../_components/state";
import { types } from "../archive-filters";
import { FlowGuide } from "./flow-guide";
import {
  type Filters,
  fetchReceipt,
  filterError,
  initial,
  type Receipt,
  type ReceiptView,
  receiptFilename,
  receiptNotice,
  receiptPath,
  validReceipts,
} from "./receipt";
import { type Context, type ReceiptStep, states, steps } from "./records";

function Search({ ctx, filters, change }: { ctx: Context; filters: Filters; change: (filters: Filters) => void }) {
  const choices = [
    ["type", "票种", Object.entries(types)],
    ["deviceId", "当前设备", Array.from(ctx.devices, ([id, name]) => [id, `${name} · ${id}`])],
    ["status", "当前状态", Object.entries(states)],
  ] as const;
  return (
    <section
      aria-label="演练回执筛选"
      className="panel grid min-w-0 items-end gap-3 p-4 @md:grid-cols-2 @5xl:grid-cols-[2fr_1fr_1.5fr_1fr_auto]"
    >
      <div className="min-w-0 space-y-2 @md:col-span-2 @5xl:col-auto">
        <Label htmlFor="receipt-id">记录号</Label>
        <Input
          id="receipt-id"
          placeholder="完整演练记录号"
          value={filters.id}
          autoComplete="off"
          onChange={(e) => change({ ...filters, id: e.target.value })}
        />
      </div>
      {choices.map(([key, label, options]) => (
        <div key={key} className="min-w-0 space-y-2">
          <Label htmlFor={`receipt-${key}`}>{label}</Label>
          <Select
            value={filters[key] || "all"}
            onValueChange={(value) => change({ ...filters, [key]: value === "all" ? "" : value })}
          >
            <SelectTrigger id={`receipt-${key}`} className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">不限</SelectItem>
              {options.map(([value, title]) => (
                <SelectItem key={value} value={value}>
                  {title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
      <Button variant="outline" disabled={!Object.values(filters).some(Boolean)} onClick={() => change(initial)}>
        <RotateCcw />
        清空筛选
      </Button>
    </section>
  );
}

function Entry({ step, ctx, label }: { step: ReceiptStep; ctx: Context; label?: string }) {
  return (
    <div className="min-w-0 space-y-1 wrap-anywhere">
      <p className="font-medium">
        {label ?? steps[step.action].label} · V{step.version}
      </p>
      <p className="text-muted-foreground text-xs">
        {roles[step.role].name} · {timestamp(step.at)} · {states[step.status]}
      </p>
      <p>
        {ctx.devices.get(step.deviceId)}（{step.deviceId}）
      </p>
      <p className="whitespace-pre-wrap">{step.title}</p>
      <p className="whitespace-pre-wrap">
        {step.action === "return" ? "退回意见" : "说明"}　{step.note || "未填写"}
      </p>
    </div>
  );
}

function ReceiptDetails({ ctx, row, open }: { ctx: Context; row: Receipt; open: boolean }) {
  return (
    <details open={open} className="panel group/receipt min-w-0 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 wrap-anywhere">
        <div className="min-w-0 space-y-1">
          <p className="font-medium">
            {types[row.type]} · {row.title}
          </p>
          <p className="text-muted-foreground text-xs">
            {ctx.devices.get(row.deviceId)} · {row.deviceId} · {timestamp(row.updatedAt)}
          </p>
          <p className="text-muted-foreground text-xs select-all">{row.id}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-right">
          <div>
            <p>{states[row.status]}</p>
            <p className="text-muted-foreground text-xs">
              V{row.version} · 退回 {row.corrections.length} 轮
            </p>
          </div>
          <ChevronDown className="size-4 group-open/receipt:rotate-180" />
        </div>
      </summary>
      <div className="space-y-4 border-t p-4">
        <FlowGuide row={row} />
        <h3 className="font-medium">退回更正对照</h3>
        {!row.corrections.length && <p className="text-muted-foreground">本次演练没有退回记录。</p>}
        {row.corrections.map(({ before, returned, after }, i) => (
          <section key={returned.version} className="space-y-2">
            <h4 className="font-medium">
              第 {i + 1} 轮 · {after ? "已重送" : "待重送"}
            </h4>
            <div className="bg-muted/50 grid gap-4 rounded-lg p-3 @3xl:grid-cols-3">
              <Entry ctx={ctx} step={before} label="本轮原送审" />
              <Entry ctx={ctx} step={returned} />
              {after ? <Entry ctx={ctx} step={after} /> : <p className="text-muted-foreground">尚未更正重送</p>}
            </div>
          </section>
        ))}
        <h3 className="font-medium">全部流转步骤 · 按版本升序</h3>
        <ol className="divide-y">
          {row.history.map((step) => (
            <li key={step.version} className="py-3">
              <Entry ctx={ctx} step={step} />
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

function save({ blob, name }: Awaited<ReturnType<typeof fetchReceipt>>) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  link.click();
  toast.success(`已请求下载 ${name}`);
}

type ResultProps = { ctx: Context; filters: Filters; view: ReceiptView; reload: () => void };
export function Results({ ctx, filters, view, reload }: ResultProps) {
  const { busy, execute, failure } = useOperation({ readOnly: true });
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <section className="space-y-2" aria-label="演练回执下载">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p aria-live="polite">
              共 {view.recordCount} 条演练 · {view.stepCount} 步
            </p>
            <p className="text-muted-foreground text-xs">{view.notice}</p>
            <p className="text-muted-foreground text-xs wrap-anywhere">文件名 · {receiptFilename(view)}</p>
          </div>
          <Button
            ref={button}
            disabled={busy || Boolean(failure) || ctx.actorId === undefined}
            onClick={() =>
              void execute(
                (signal) => fetchReceipt(ctx, filters, view, signal),
                (file) => {
                  // 筛选结果卸载时，同步移除的按钮先于请求清理，迟到的文件不能触发保存。
                  if (button.current?.isConnected) save(file);
                },
              )
            }
          >
            <Download />
            {busy ? "正在核对文件…" : "下载演练回执 CSV"}
          </Button>
        </div>
        {ctx.actorId === undefined && <p role="status">未确认当前账号身份，暂不能下载，请重新登录。</p>}
        <Failure failure={failure} />
        {failure && (
          <Button variant="outline" size="sm" onClick={reload}>
            保留筛选，重新查询
          </Button>
        )}
      </section>
      {view.items.length === 0 && <Empty>没有匹配的演练，可下载带演练声明的空表头。</Empty>}
      {view.items.map((row) => (
        <ReceiptDetails key={row.id} ctx={ctx} row={row} open={view.recordCount === 1} />
      ))}
    </>
  );
}

export function Receipts({
  ctx,
  stationName,
  initialId,
  close,
}: {
  ctx: Context;
  stationName: string;
  initialId: string;
  close: () => void;
}) {
  const [filters, change] = useState({ ...initial, id: initialId });
  const error = filterError(ctx, filters);
  const path = error ? null : receiptPath(ctx.stationId, filters);
  const result = useResource<ReceiptView>(ctx.role, path);
  const view = result.data && validReceipts(ctx, filters, result.data) ? result.data : undefined;
  return (
    <div className="min-w-0 space-y-4">
      <PageHeading
        title="两票流转回查"
        detail={`${stationName} · ${ctx.stationId} · 只读 · ${view ? "仅含演练回执，与两票档案分开保存。" : receiptNotice}`}
        reload={error ? undefined : result.reload}
      >
        <Button variant="outline" onClick={close}>
          <ArrowLeft />
          返回流程演练
        </Button>
      </PageHeading>
      <Search ctx={ctx} filters={filters} change={change} />
      <p className="text-muted-foreground text-xs">
        按当前设备和状态精确筛选。展开记录可核对历史设备、退回意见和重送内容。时间均为东八区。
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {!error && !view && (
        <Pending
          reload={result.reload}
          error={
            result.error ??
            (result.data !== undefined
              ? "回执与本站筛选、历史步骤或文件校验信息不符，已停止展示和下载。请重新查询。"
              : undefined)
          }
        />
      )}
      {view && (
        <Results
          key={`${path}:${view.snapshot}:${view.csvSha256}`}
          ctx={ctx}
          filters={filters}
          view={view}
          reload={result.reload}
        />
      )}
    </div>
  );
}
