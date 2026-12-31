"use client";

import { type ReactNode, useMemo, useRef, useState } from "react";

import { Info, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOperation, useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import { Failure, Pending } from "../../_components/state";
import { ViewHint } from "../../_components/view-hint";
import { RowInfo } from "../../organization/list-tools";
import {
  type Draft,
  draftFor,
  hasCaptureInput,
  type Request,
  receiptText,
  type Selection,
  selectMessage,
  submit,
} from "./actions";
import { ReceiveForm, ShareForm } from "./forms";
import { Alerts, Inbox, Messages, Publications, Subscriptions } from "./monitor";
import { type Message, type Overview, validOverview } from "./protocol";

type View = {
  tab: string;
  inbox?: string;
  draft: Draft;
  initialTime?: string;
  selection: Selection;
  notice?: string;
};

function Workspace({
  data,
  view,
  update,
  reload,
  confirmDiscard,
  draftNotice,
}: {
  data: Overview;
  view: View;
  update: (view: View) => void;
  reload: () => void;
  confirmDiscard: (proceed: () => void) => void;
  draftNotice: ReactNode;
}) {
  const scope = useStation();
  const panel = useRef<HTMLDivElement>(null);
  const { busy, execute, failure } = useOperation();
  useScopeChangeNotice(busy ? "采集与共享正在提交，请等待回执。" : undefined, { navigation: true });
  const editable = scope.role === "operator";
  const disabled = busy || !!failure?.conflict;
  const change = (patch: Partial<View>) => update({ ...view, notice: undefined, ...patch });
  const refresh = () => {
    change({});
    reload();
  };
  function editDraft(draft: Draft, replace?: "draft" | "number") {
    if (disabled || !editable) return;
    if (replace === "draft") confirmDiscard(() => change({ draft, initialTime: draft.occurredAt }));
    else if (replace === "number" && view.draft.messageNo) confirmDiscard(() => change({ draft }));
    else change({ draft });
  }
  function send(request: Request, fromForm?: boolean) {
    if (disabled || !editable) return;
    change({});
    void execute(
      (signal) => submit(scope, data, request, signal),
      (row) => {
        let draft = view.draft;
        if (fromForm && "messageNo" in row) {
          const next = draftFor(data, row);
          draft = {
            ...next,
            messageNo: "",
            correctsId: null,
            occurredAt: row.replayed ? (data.serverTime ?? row.at) : row.at,
          };
          if ("reading" in draft) draft = { ...draft, kind: "energy", reading: "" };
        }
        change({ draft, initialTime: fromForm ? draft.occurredAt : view.initialTime, notice: receiptText(row) });
        reload();
      },
    );
  }
  function openMessage(message: Message, timely = false) {
    if (!editable || disabled) return;
    const capturing = message.status === "rejected" || timely;
    function open() {
      if (capturing) {
        const draft = draftFor(data, message);
        change({
          tab: "messages",
          draft: { ...draft, messageNo: `demo-${Date.now()}` },
          initialTime: draft.occurredAt,
        });
      } else {
        change({ tab: "sharing", selection: selectMessage(data, message) });
      }
      requestAnimationFrame(() =>
        panel.current?.querySelector<HTMLElement>(capturing ? "#exchange-no" : "#exchange-share")?.focus(),
      );
    }
    if (capturing) confirmDiscard(open);
    else open();
  }
  const writer = editable ? { disabled, send } : undefined;
  const open = data.alerts.filter((a) => a.status === "open").length;
  return (
    <div ref={panel} className="@container min-w-0 space-y-4 wrap-anywhere text-[length:var(--work-body)]">
      {busy ? <p role="status">正在提交，请勿重复操作…</p> : draftNotice}
      {view.notice && (
        <p role="status" className="bg-muted rounded-lg p-3">
          {view.notice}
        </p>
      )}
      <Failure failure={failure} onRefresh={refresh} />
      <Tabs value={view.tab} onValueChange={(tab) => change({ tab })} className="min-w-0 gap-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <TabsList
            aria-label="采集与共享演练"
            className="max-w-full shrink-0 flex-wrap gap-1 group-data-horizontal/tabs:h-auto [&_button]:h-auto [&_button]:min-h-[32px] [&_button]:flex-auto [&_button]:whitespace-nowrap [&_button]:text-[length:var(--work-body)]"
          >
            <TabsTrigger value="messages" disabled={busy}>
              采集消息（{data.messages.length}）
            </TabsTrigger>
            <TabsTrigger value="sharing" disabled={busy}>
              订阅与发布
            </TabsTrigger>
            <TabsTrigger value="inbox" disabled={busy}>
              本地收件箱（{data.inbox.length}）
            </TabsTrigger>
            <TabsTrigger value="alerts" disabled={busy}>
              告警记录（未恢复 {open}）
            </TabsTrigger>
          </TabsList>
          <div className="ml-auto flex max-w-full items-center gap-1.5">
            <span className="text-muted-foreground">{editable ? "原业务只读" : "只读"} · 不接设备、不外发</span>
            <RowInfo label="采集与投递规则" icon={<Info aria-hidden />}>
              <p>仅用虚构编号，同一来源的各类消息共用编号。每条消息向同一订阅仅发布一次。</p>
              <p>有效电量读数为 0–1,000,000,000 kWh 的整数，异常读数会被拒收并触发告警。</p>
              <p>时间均为东八区。投递失败后最多手动重试 {data.maxRetries} 次。</p>
              {data.serverTime && <p>样例基准 {data.serverTime.slice(0, 19).replace("T", " ")}</p>}
              {data.delayThresholdSeconds != null && (
                <p>发生至接收超过 {data.delayThresholdSeconds} 秒为延迟。同来源、同类别的下一条及时消息可恢复告警。</p>
              )}
            </RowInfo>
            <ViewHint text="刷新演练">
              <Button variant="outline" size="icon-sm" disabled={busy} onClick={refresh} aria-label="刷新演练">
                <RefreshCw />
              </Button>
            </ViewHint>
          </div>
        </div>
        <TabsContent value="messages" className="min-w-0 space-y-4">
          {writer && <ReceiveForm data={data} writer={writer} draft={view.draft} change={editDraft} />}
          <Messages data={data} writer={writer} openMessage={openMessage} />
        </TabsContent>
        <TabsContent value="sharing" className="min-w-0 space-y-4">
          {writer && (
            <ShareForm
              data={data}
              writer={writer}
              selection={view.selection}
              change={(selection) => change({ selection })}
            />
          )}
          <Subscriptions data={data} />
          <Publications data={data} writer={writer} />
        </TabsContent>
        <TabsContent value="inbox" className="min-w-0 space-y-4">
          <Inbox data={data} refresh={refresh} box={view.inbox ?? ""} setBox={(inbox) => change({ inbox })} />
        </TabsContent>
        <TabsContent value="alerts" className="min-w-0">
          <Alerts data={data} writer={writer} openMessage={openMessage} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

// 只保留同一站点和身份下的输入。重读总览时卸载操作区，旧请求及冲突锁随之释放。
export default function Exchange() {
  const { role, station } = useStation();
  const { data: raw, error, reload } = useResource<unknown>(role, stationPath(station.id, "exchange/overview"));
  const data = useMemo(() => (validOverview(raw, station.id, true) ? raw : null), [raw, station.id]);
  const [view, setView] = useState<View | null>(null);
  // 重读会卸载 Workspace。输入和离开保护需一起保留，包括读取失败时。
  const dirty = role === "operator" && !!view && hasCaptureInput(view.draft, view.initialTime);
  const notice = "本页保留了采集草稿，请先核对后提交或放弃草稿。";
  useScopeChangeNotice(dirty ? notice : undefined, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    "继续将覆盖或清除当前采集输入，已有回执不受影响。",
  );
  function discard() {
    if (!view || !data) return setView(null);
    const draft = draftFor(data, undefined, view.draft.kind);
    setView({ ...view, draft, initialTime: draft.occurredAt });
  }
  const draftNotice = dirty && (
    <div className="bg-muted flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-[length:var(--work-body)]">
      <span role="status">采集草稿未提交</span>
      <Button variant="outline" size="sm" onClick={() => confirmDiscard(discard)}>
        放弃采集草稿
      </Button>
    </div>
  );
  return (
    <>
      {data ? (
        <Workspace
          data={data}
          view={
            view ?? {
              tab: "messages",
              draft: draftFor(data),
              initialTime: data.serverTime,
              selection: selectMessage(data),
            }
          }
          update={setView}
          reload={reload}
          confirmDiscard={confirmDiscard}
          draftNotice={draftNotice}
        />
      ) : (
        <>
          {draftNotice}
          <Pending
            error={raw === undefined ? error : "本站采集与共享数据或关联原件未核清，请刷新核对。"}
            reload={reload}
          />
        </>
      )}
      {discardDialog}
    </>
  );
}
