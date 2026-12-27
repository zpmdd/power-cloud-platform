import { useEffect, useId, useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, errorMessage, jsonRequest, requireCurrentActor, stationPath } from "@/lib/api";
import { type Role, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { readDepartment } from "./department";
import {
  type DraftArchive,
  type DraftChange,
  type DraftRequest,
  draftRequest,
  matchesArchive,
  matchesDraftReceipt,
  reasonError,
} from "./draft";
import { MatchedItems } from "./history";
import type { Report } from "./report";
import { snapshotText } from "./review";

const archivePath = (report: Report) =>
  stationPath(report.stationId, `checklists/reports/${encodeURIComponent(report.id ?? "")}/draft-history`);

export function useDraftArchive(report: Report | undefined, role: Role) {
  const [loaded, setLoaded] = useState<{ report: Report; role: Role; view?: DraftArchive; error?: string }>();
  useEffect(() => {
    if (!report?.id) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read(original: Report) {
      const view = await jsonRequest<DraftArchive | null>(role, archivePath(original), signal);
      if (view?.sourceDigest && !globalThis.crypto?.subtle)
        throw new ApiError("当前环境无法核对草稿档案，请使用本机地址或 HTTPS 连接。", 0);
      if (!view || !(await matchesArchive(view, original)))
        throw new ApiError("草稿档案与原月表不一致，请刷新核对。", 0);
      return view;
    }
    void read(report).then(
      (view) => {
        if (!signal.aborted) setLoaded({ report, role, view });
      },
      (error) => {
        if (signal.aborted) return;
        const legacy = error instanceof ApiError && error.status === 404;
        setLoaded({ report, role, error: legacy ? "当前服务未提供草稿档案。" : errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [report, role]);
  return loaded && loaded.report === report && loaded.role === role ? loaded : undefined;
}

export function WithdrawButton({
  report,
  projectId,
  open,
}: {
  report: Report;
  projectId: string;
  open: (view: DraftArchive) => void;
}) {
  const { station, role } = useStation();
  const loaded = useDraftArchive(report, role);
  const view = loaded?.view;
  if (!loaded)
    return (
      <span role="status" className="text-muted-foreground text-xs">
        正在核对整份草稿…
      </span>
    );
  if (loaded.error || (view && view.projectId !== projectId))
    return (
      <span role="status" className="text-muted-foreground text-xs">
        {loaded.error ?? "项目部编号不符，请刷新核对。"}
      </span>
    );
  if (role !== "operator" || station.id !== report.stationId || view?.draftAction !== "withdraw") return null;
  return (
    <Button size="sm" variant="outline" onClick={() => open(view)}>
      撤回草稿
    </Button>
  );
}

export function WithdrawalFields({
  reason,
  change,
  confirmed,
  confirm,
  disabled,
}: {
  reason: string;
  change: (reason: string) => void;
  confirmed: boolean;
  confirm: (value: boolean) => void;
  disabled: boolean;
}) {
  const reasonId = useId();
  const error = reason && reasonError(reason);
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2 rounded-md border p-3 text-sm">
      <p>
        撤回整份草稿，保留原号、模板、撤前整表、答案、备注、原因和版本。本站及项目部该月仍占用，只能按原模板空白重填。
      </p>
      <label htmlFor={reasonId} className="block">
        撤回原因（必填，最多 500 字）
      </label>
      <Textarea
        id={reasonId}
        required
        rows={2}
        value={reason}
        onChange={(event) => {
          change(event.target.value);
          confirm(false);
        }}
      />
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          required
          className="mt-0.5 size-4 shrink-0"
          checked={confirmed}
          onChange={(event) => confirm(event.target.checked)}
        />
        已核对整表，确认撤回并保留原月登记
      </label>
    </fieldset>
  );
}

export function DraftRecords({ view }: { view: DraftArchive }) {
  if (!view.history.length) return null;
  return (
    <section className="min-w-0 shrink-0 text-sm">
      <h3 className="font-medium">草稿档案 · 只读</h3>
      <p className="text-muted-foreground text-xs">仅列撤回前及首次重填保存的整表，普通续填不逐版列示。</p>
      {[...view.history].reverse().map((entry) => (
        <details key={entry.requestId} className="border-b py-2">
          <summary className="cursor-pointer [overflow-wrap:anywhere]">
            V{entry.version} ·{" "}
            {entry.action === "withdraw" ? `撤回草稿 · 查看撤前 V${entry.draft.version}` : "重填首存"}
            {" · "}
            {timestamp(entry.at)} · 已填 {entry.draft.filled} / {entry.draft.total} · 异常 {entry.draft.issues}
          </summary>
          {entry.reason && (
            <p className="my-2 [overflow-wrap:anywhere] whitespace-pre-wrap">撤回原因 · {entry.reason}</p>
          )}
          <MatchedItems items={entry.draft.items} />
        </details>
      ))}
    </section>
  );
}

export function useDraftChange(view: DraftArchive | undefined, refresh: () => void) {
  const { station, role, actorId } = useStation();
  const { busy, failure, execute } = useOperation();
  const [uncertain, setUncertain] = useState<DraftRequest>();

  function run(change?: DraftChange) {
    if (
      !view ||
      role !== "operator" ||
      view.current.stationId !== station.id ||
      busy ||
      failure?.conflict ||
      (change && (uncertain || view.draftAction !== change.action))
    )
      return;
    const before = view;
    const request = change ? draftRequest(before, change) : uncertain;
    if (!request) return;
    const path = archivePath(before.current);
    void execute(
      async (signal) => {
        requireCurrentActor({ role, stationId: station.id, actorId }, signal);
        let received = false;
        try {
          // 未能核实的请求只能回查，不能改用普通续填或重复发送。
          let receipt: DraftArchive | undefined;
          if (change) {
            receipt = await jsonRequest<DraftArchive>(role, path, signal, { method: "POST", body: request });
            received = true;
            if (!(await matchesDraftReceipt(receipt, before, request))) throw new Error("回执待核对");
          }
          const [month, archive] = await Promise.all([
            jsonRequest<Report>(role, stationPath(station.id, `checklists/form?month=${request.month}`), signal),
            jsonRequest<DraftArchive>(role, path, signal),
          ]);
          if (
            !(await matchesDraftReceipt(archive, before, request, month)) ||
            (receipt &&
              (receipt.current.version > month.version ||
                snapshotText(receipt.history) !== snapshotText(archive.history.slice(0, receipt.history.length))))
          )
            throw new Error("原月表与档案待核对");
          const check = await readDepartment(month, role, signal);
          if (check.state !== "ready" || check.projectId !== request.projectId) throw new Error("原月登记待核对");
          return month;
        } catch (error) {
          if (
            signal.aborted ||
            (!received &&
              change &&
              error instanceof ApiError &&
              error.status >= 400 &&
              error.status < 500 &&
              error.status !== 408)
          )
            throw error;
          setUncertain(request);
          throw new ApiError("本次结果尚未核实，请保留输入，按请求号重新核对原月表和草稿档案。", 0);
        }
      },
      (month) => {
        refresh();
        const version = request.version + 1;
        const latest = month.version > version ? `，当前已更新至 V${month.version}` : "";
        toast.success(
          `${month.month} · ${request.action === "withdraw" ? "草稿已撤回" : "重填草稿已保存"} V${version}${latest}`,
        );
      },
    );
  }

  return { busy, failure, uncertain, run };
}
