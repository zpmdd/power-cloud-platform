"use client";

import { useMemo, useRef, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useOperation, useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Failure, Pending } from "../../_components/state";
import { type Draft, draftFor, type Request, receiptText, type Selection, selectMessage, submit } from "./actions";
import { ReceiveForm, ShareForm } from "./forms";
import { Alerts, Inbox, Messages, Publications, Subscriptions } from "./monitor";
import { type Message, type Overview, validOverview } from "./protocol";

type View = {
  tab: string;
  draft: Draft;
  selection: Selection;
  notice?: string;
};

function Workspace({
  data,
  view,
  update,
  reload,
}: {
  data: Overview;
  view: View;
  update: (view: View) => void;
  reload: () => void;
}) {
  const scope = useStation();
  const panel = useRef<HTMLDivElement>(null);
  const { busy, execute, failure } = useOperation();
  const editable = scope.role === "operator";
  const disabled = busy || !!failure?.conflict;
  const change = (patch: Partial<View>) => update({ ...view, notice: undefined, ...patch });
  const refresh = () => {
    change({});
    reload();
  };
  function send(request: Request, fromForm?: boolean) {
    if (disabled || !editable) return;
    change({});
    void execute(
      (signal) => submit(scope, data, request, signal),
      (row) => {
        const draft = fromForm ? { ...view.draft, reading: "", messageNo: "", correctsId: null } : view.draft;
        change({ draft, notice: receiptText(row) });
        reload();
      },
    );
  }
  function openMessage(message: Message) {
    if (!editable || disabled) return;
    if (message.status === "rejected") {
      change({ tab: "messages", draft: draftFor(data, message) });
    } else {
      change({ tab: "sharing", selection: selectMessage(data, message) });
    }
    requestAnimationFrame(() =>
      panel.current
        ?.querySelector<HTMLElement>(message.status === "rejected" ? "#exchange-no" : "#exchange-share")
        ?.focus(),
    );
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
          <p className="text-muted-foreground">仅手动演练，不连接设备、不向外投递。日报、缺陷和巡检等原业务只读。</p>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={refresh}>
          <RefreshCw />
          刷新演练
        </Button>
      </div>
      {busy && <p role="status">正在提交，请勿重复操作…</p>}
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
          {writer && (
            <ReceiveForm data={data} writer={writer} draft={view.draft} change={(draft) => change({ draft })} />
          )}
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
  const { data: raw, error, reload } = useResource<unknown>(role, stationPath(station.id, "exchange"));
  const data = useMemo(() => (validOverview(raw, station.id) ? raw : null), [raw, station.id]);
  const [view, setView] = useState<View | null>(null);
  if (raw === undefined) return <Pending error={error} reload={reload} />;
  if (!data) return <Pending error="采集与共享数据与本站或关联记录不符，请重试。" reload={reload} />;
  const current = view ?? { tab: "messages", draft: draftFor(data), selection: selectMessage(data) };
  return <Workspace data={data} view={current} update={setView} reload={reload} />;
}
