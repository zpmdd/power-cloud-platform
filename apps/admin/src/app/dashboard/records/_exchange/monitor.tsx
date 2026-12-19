import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { canRetry, replaySample } from "./actions";
import { inboxName, Picker, sourceName, type Writer } from "./forms";
import { type Alert, type Message, matchingInbox, type Overview, type Publication } from "./protocol";

function Table({ label, headers, children }: { label: string; headers: string[]; children: ReactNode }) {
  return (
    <div className="panel min-w-0 overflow-hidden">
      <h3 className="p-4 font-medium">{label}</h3>
      <table
        aria-label={label}
        className="data-table table-fixed whitespace-normal @max-3xl:block @max-3xl:[&_tbody]:block @max-3xl:[&_tbody_tr]:grid @max-3xl:[&_tbody_tr]:grid-cols-1 @max-3xl:[&_tbody_tr]:border-b @max-3xl:[&_tbody_tr]:py-2 @max-3xl:[&_td]:border-0 @max-3xl:[&_td]:py-1"
      >
        <thead className="@max-3xl:sr-only">
          <tr>
            {headers.map((label) => (
              <th scope="col" key={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function Time({ value }: { value: string }) {
  return (
    <time dateTime={value} className="text-muted-foreground text-xs tabular-nums">
      {timestamp(value)}
    </time>
  );
}

function Links({ data, message: m }: { data: Overview; message: Message }) {
  const device = data.devices.find((d) => d.id === m.deviceId);
  return (
    <>
      <td>
        <p className="font-medium">{m.messageNo}</p>
        <p>
          {sourceName(m.source)} · {m.kwh === null ? "拒收" : `${m.kwh} kWh`}
        </p>
        <Time value={m.at} />
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer">消息编号与关联</summary>
          <p>消息 {m.id}</p>
          <p>缺陷 {m.defectId ?? "未关联"}</p>
          <p>巡检 {m.taskId ?? "未关联"}</p>
          {m.correctsId && <p>纠正原消息 {m.correctsId}</p>}
        </details>
      </td>
      <td>
        <p>
          {device?.name} · {m.deviceId}
        </p>
        <p>
          日报 {m.date} · V{m.dailyVersion}
        </p>
        <p className="text-muted-foreground text-xs">接收时站点电量 {m.dailyKwh} kWh</p>
        {m.correctsId && <p>纠正自 {data.messages.find((r) => r.id === m.correctsId)?.messageNo}</p>}
      </td>
    </>
  );
}

function Delivery({ p, writer }: { p: Publication; writer?: Writer }) {
  const retry = (simulateFailure: boolean) =>
    writer?.send({ kind: "retry", id: p.id, body: { version: p.version, simulateFailure } });
  return (
    <>
      <p className={p.status === "failed" ? "text-destructive" : "font-medium"}>
        {p.reason ?? "已送达"} · V{p.version}
      </p>
      {p.status === "failed" && <p>{canRetry(p) ? `可重试 ${p.retriesLeft} 次` : "重试已用完，告警保留"}</p>}
      <details className="my-1 text-xs">
        <summary className="cursor-pointer">投递历史（{p.history.length}）</summary>
        <p>发布 {p.id}</p>
        <p>订阅 {p.subscriptionId}</p>
        <ol className="space-y-1">
          {p.history.map((a) => (
            <li key={a.version}>
              <Time value={a.at} />
              <p>
                {a.version === 1 ? "首次发布" : `重试 ${a.version - 1}`} · {a.reason ?? "已送达"}
              </p>
            </li>
          ))}
        </ol>
      </details>
      {writer && canRetry(p) && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" disabled={writer.disabled} onClick={() => retry(false)}>
            重试投递
          </Button>
          <Button size="sm" variant="outline" disabled={writer.disabled} onClick={() => retry(true)}>
            模拟重试失败
          </Button>
        </div>
      )}
    </>
  );
}

type Props = { data: Overview; writer?: Writer; openMessage: (m: Message) => void };

function Correction({ writer, openMessage, m }: { writer?: Writer; openMessage: Props["openMessage"]; m: Message }) {
  return (
    writer && (
      <Button size="sm" variant="outline" disabled={writer.disabled} onClick={() => openMessage(m)}>
        纠正读数
      </Button>
    )
  );
}

export function Messages({ data, writer, openMessage }: Props) {
  if (!data.messages.length) return <Empty>本站尚未接收虚构样例。</Empty>;
  return (
    <Table
      label={`采集回执 · ${data.messages.length} 条`}
      headers={["消息号 / 来源 / 读数", "关联设备 / 日报", "接收状态", "后续处理"]}
    >
      {data.messages.map((m) => {
        const corrected = data.messages.find((row) => row.correctsId === m.id);
        const replay = replaySample(m);
        return (
          <tr key={m.id}>
            <Links data={data} message={m} />
            <td>{m.status === "accepted" ? "已接收" : <p className="text-destructive">已拒收 · {m.reason}</p>}</td>
            <td>
              {corrected && <p>已恢复 · {corrected.messageNo}</p>}
              {!corrected && m.status === "rejected" && (
                <>
                  <p>待纠正</p>
                  <Correction writer={writer} openMessage={openMessage} m={m} />
                </>
              )}
              {replay && writer && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={writer.disabled} onClick={() => openMessage(m)}>
                    去发布
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writer.disabled}
                    onClick={() => writer.send({ kind: "messages", body: replay })}
                  >
                    重放接收
                  </Button>
                </div>
              )}
              {replay && !writer && <p>已发布 {data.publications.filter((p) => p.messageId === m.id).length} 次</p>}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

export function Subscriptions({ data }: { data: Overview }) {
  if (!data.subscriptions.length) return <Empty>尚无本地订阅。</Empty>;
  return (
    <Table label="本站订阅" headers={["来源", "收件箱", "订阅时间", "订阅编号"]}>
      {data.subscriptions.map((s) => (
        <tr key={s.id}>
          <td>{sourceName(s.source)}</td>
          <td>{inboxName(s.subscriber)}</td>
          <td>
            <Time value={s.at} />
          </td>
          <td className="text-xs">{s.id}</td>
        </tr>
      ))}
    </Table>
  );
}

function destination(data: Overview, p: Publication) {
  return data.subscriptions.find((s) => s.id === p.subscriptionId)?.subscriber;
}

export function Publications({ data, writer, inbox }: { data: Overview; writer?: Writer; inbox?: Publication[] }) {
  const rows = inbox ?? data.publications;
  if (!rows.length) return <Empty>{inbox ? "该收件箱暂无成功投递。" : "暂无本地发布记录。"}</Empty>;
  return (
    <Table
      label={inbox ? `已入箱 · ${rows.length} 条` : `投递监控 · 每条最多手动重试 ${data.maxRetries} 次`}
      headers={["消息号 / 来源 / 读数", "关联设备 / 日报", "本地收件箱 / 最近投递", "状态与历史"]}
    >
      {rows.map((p) => {
        const message = data.messages.find((m) => m.id === p.messageId);
        const subscriber = destination(data, p);
        return (
          message &&
          subscriber && (
            <tr key={p.id}>
              <Links data={data} message={message} />
              <td>
                <p>{inboxName(subscriber)}</p>
                <Time value={p.at} />
              </td>
              <td>
                <Delivery p={p} writer={writer} />
              </td>
            </tr>
          )
        );
      })}
    </Table>
  );
}

function Recovery({ a, data }: { a: Alert; data: Overview }) {
  const correction = data.messages.find((m) => m.id === a.recoveryId);
  return (
    <>
      <p className="font-medium">
        {a.recoveredAt ? "已恢复" : "未恢复"} · {a.kind === "message" ? "采集拒收" : "投递失败"}
      </p>
      <p>{a.reason}</p>
      <p>
        发生 <Time value={a.at} />
      </p>
      {a.recoveredAt && (
        <>
          <p>
            恢复 <Time value={a.recoveredAt} />
          </p>
          <p>{correction ? `纠正消息 ${correction.messageNo}` : "重试已送达"}</p>
          <p className="text-muted-foreground text-xs">恢复编号 {a.recoveryId}</p>
        </>
      )}
    </>
  );
}

export function Alerts({ data, writer, openMessage }: Props) {
  if (!data.alerts.length) return <Empty>暂无采集或投递告警。</Empty>;
  return (
    <Table label="告警与恢复记录" headers={["消息号 / 来源 / 读数", "关联设备 / 日报", "原因与恢复", "处理记录"]}>
      {data.alerts.map((a) => {
        const p = data.publications.find((row) => row.id === a.subjectId);
        const m = data.messages.find((row) => row.id === (p?.messageId ?? a.subjectId));
        const subscriber = p && destination(data, p);
        return (
          m && (
            <tr key={a.subjectId}>
              <Links data={data} message={m} />
              <td>
                <Recovery a={a} data={data} />
              </td>
              <td>
                {subscriber && <p>{inboxName(subscriber)}</p>}
                {p && <Delivery p={p} writer={writer} />}
                {!p && a.status === "open" && (
                  <>
                    <p>待纠正</p>
                    <Correction m={m} writer={writer} openMessage={openMessage} />
                  </>
                )}
                {!p && a.status === "recovered" && <p>原拒收回执已保留</p>}
              </td>
            </tr>
          )
        );
      })}
    </Table>
  );
}

export function Inbox({ data, refresh }: { data: Overview; refresh: () => void }) {
  const { role } = useStation();
  const query = useResource<unknown>(role, stationPath(data.stationId, "exchange/inbox"));
  const [box, setBox] = useState("");
  if (query.data === undefined) return <Pending error={query.error} reload={query.reload} />;
  if (!matchingInbox(data, query.data))
    return <Pending error="收件箱与本站投递记录不一致，请重新读取总览。" reload={refresh} />;
  const rows = query.data.filter((row) => !box || destination(data, row) === box);
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Picker
          label="查看已送达消息"
          value={box}
          options={data.subscribers.map((id) => [id, inboxName(id)])}
          change={setBox}
          empty="全部收件箱"
        />
        <Button variant="outline" onClick={query.reload}>
          查询收件箱
        </Button>
      </div>
      <Publications data={data} inbox={rows} />
    </>
  );
}
