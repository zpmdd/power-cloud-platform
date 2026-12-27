"use client";

import { type ReactNode, useMemo, useRef, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOperation, useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles } from "@/lib/power";

import { useDiscardChanges } from "../../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../../_components/scope";
import { Failure, Pending } from "../../_components/state";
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
    <div ref={panel} className="@container min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-semibold">
            本站虚构演练 · {roles[scope.role].name}
            {editable ? "可操作" : "只读"}
          </h2>
          <p className="text-muted-foreground">仅手动演练，不连接设备、不向外投递。所有原业务只读。</p>
          <p className="text-muted-foreground">
            超过 {data.delayThresholdSeconds} 秒为延迟。同来源、同类别下一条及时接收的消息会恢复延迟告警。
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={refresh}>
          <RefreshCw />
          刷新演练
        </Button>
      </div>
      {busy ? <p role="status">正在提交，请勿重复操作…</p> : draftNotice}
      {view.notice && (
        <p role="status" className="bg-muted rounded-lg p-3">
          {view.notice}
        </p>
      )}
      <Failure failure={failure} onRefresh={refresh} />
      <Tabs value={view.tab} onValueChange={(tab) => change({ tab })} className="min-w-0 gap-4">
        <div className="min-w-0 overflow-x-auto">
          <TabsList
            aria-label="采集与共享演练"
            className="@max-2xl:grid @max-2xl:h-auto @max-2xl:w-full @max-2xl:grid-cols-2 @max-2xl:[&_button]:whitespace-normal"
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
              告警记录（{open} 未恢复）
            </TabsTrigger>
          </TabsList>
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
          <Inbox data={data} refresh={refresh} />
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
    <div className="bg-muted flex flex-wrap items-center gap-2 rounded-lg p-3 text-sm">
      <span role="status">{notice}</span>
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
