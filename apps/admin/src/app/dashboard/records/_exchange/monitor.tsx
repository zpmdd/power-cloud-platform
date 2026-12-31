import { Children, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { useTableRows } from "../../organization/list-tools";
import { canRetry, replaySample } from "./actions";
import { inboxName, Picker, sourceName, type Writer } from "./forms";
import {
  type Alert,
  categories,
  findCandidate,
  type Message,
  matchingInbox,
  type Overview,
  type Publication,
  referencesWithdrawnTask,
} from "./protocol";

function Table({ label, headers, children }: { label: string; headers: string[]; children: ReactNode }) {
  const rows = Children.toArray(children);
  const { visible, pager } = useTableRows(rows, {});
  return (
    <div className="panel min-w-0">
      <h3 className="panel-title border-b px-4 py-3">{label}</h3>
      <table
        aria-label={label}
        className="data-table [&_summary]:text-primary [&_td_button]:text-primary table-fixed whitespace-normal @max-3xl:block [&_summary]:cursor-pointer [&_summary]:font-medium @max-3xl:[&_tbody]:block @max-3xl:[&_tbody_tr]:grid @max-3xl:[&_tbody_tr]:h-auto @max-3xl:[&_tbody_tr]:grid-cols-1 @max-3xl:[&_tbody_tr]:border-b @max-3xl:[&_tbody_tr]:py-2 [&_td]:space-y-1 [&_td]:py-3 [&_td]:align-top @max-3xl:[&_td]:border-0 @max-3xl:[&_td]:py-1 [&_td_button]:h-auto [&_td_button]:text-left [&_td_button]:whitespace-normal"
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
        <tbody>{visible}</tbody>
      </table>
      {rows.length > 10 && pager}
    </div>
  );
}

function Time({ value }: { value: string }) {
  return (
    <time dateTime={value} className="text-muted-foreground text-[length:var(--work-label)] tabular-nums">
      {timestamp(value)}
    </time>
  );
}

function Links({ data, message: m }: { data: Overview; message: Message }) {
  const current = "recordId" in m ? findCandidate(data, m.kind, m.recordId) : null;
  const withdrawn = referencesWithdrawnTask(data, m);
  const day = "date" in m ? data.days.find((d) => d.date === m.date) : null;
  return (
    <>
      <td>
        <p className="font-medium">{m.messageNo}</p>
        <p>
          {sourceName(m.source)} · {categories[m.kind ?? "energy"]}
        </p>
        {m.occurredAt && (
          <p>
            发生 <Time value={m.occurredAt} />
          </p>
        )}
        <p>
          接收 <Time value={m.at} />
        </p>
        {m.sequence ? (
          <p className={m.delayed ? "text-destructive" : "text-muted-foreground"}>
            序号 {m.sequence} · {m.delayed ? "延迟" : "及时"}（{m.delaySeconds} 秒）
          </p>
        ) : (
          <p className="text-muted-foreground text-[length:var(--work-label)]">旧版电量 · 发生时间与延迟未记录</p>
        )}
        <details className="mt-1 space-y-1 text-[length:var(--work-label)]">
          <summary className="focus-visible:outline-ring rounded py-1 focus-visible:outline-2">消息编号与关联</summary>
          <p>
            消息 <span className="select-all">{m.id}</span>
          </p>
          {"deviceId" in m && (
            <>
              <p>缺陷 {m.defectId ?? "未关联"}</p>
              <p>
                巡检 {m.taskId ?? "未关联"}
                {withdrawn && "（已撤派，仅留原号）"}
              </p>
            </>
          )}
          {m.correctsId && <p>纠正原消息 {m.correctsId}</p>}
        </details>
      </td>
      <td>
        {"recordId" in m ? (
          <>
            <p>{m.recordId}</p>
            <p>
              接收快照 V{m.recordVersion} · {m.expectedValue}
            </p>
            <p>推送值 {m.value ?? "已拒收，不留原值"}</p>
            {withdrawn && (
              <p className="text-muted-foreground text-[length:var(--work-label)]">
                工单已撤派，仅展示引用时的版本和状态。
              </p>
            )}
            {current && (
              <p className="text-muted-foreground text-[length:var(--work-label)]">
                当前业务原值 V{current.recordVersion} · {current.value}
              </p>
            )}
          </>
        ) : (
          <>
            <p>
              {data.devices.find((d) => d.id === m.deviceId)?.name} · {m.deviceId}
            </p>
            <p>设备读数 {m.kwh === null ? "已拒收，不留原值" : `${m.kwh} kWh`}</p>
            <p>
              日报 {m.date} · V{m.dailyVersion}
            </p>
            <p>接收时站点电量 {m.dailyKwh} kWh</p>
            {day && (
              <p className="text-muted-foreground text-[length:var(--work-label)]">
                当前日报 V{day.version} · {day.kwh} kWh
              </p>
            )}
          </>
        )}
        {m.correctsId && <p>纠正自 {data.messages.find((row) => row.id === m.correctsId)?.messageNo}</p>}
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
      <details className="my-1 text-[length:var(--work-label)]">
        <summary className="focus-visible:outline-ring rounded py-1 focus-visible:outline-2">
          投递历史（{p.history.length}）
        </summary>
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
          <Button size="sm" variant="ghost" disabled={writer.disabled} onClick={() => retry(false)}>
            重试投递
          </Button>
          <Button size="sm" variant="ghost" disabled={writer.disabled} onClick={() => retry(true)}>
            模拟重试失败
          </Button>
        </div>
      )}
    </>
  );
}

type Props = { data: Overview; writer?: Writer; openMessage: (m: Message, timely?: boolean) => void };

function Correction({ data, writer, openMessage, m }: Props & { m: Message }) {
  if (referencesWithdrawnTask(data, m)) return <p>原工单已撤派，不能按原关联纠正。</p>;
  return (
    <>
      <p>待纠正</p>
      {writer && (
        <Button size="sm" variant="ghost" disabled={writer.disabled} onClick={() => openMessage(m)}>
          {"recordId" in m ? "纠正推送" : "纠正读数"}
        </Button>
      )}
    </>
  );
}

export function Messages({ data, writer, openMessage }: Props) {
  if (!data.messages.length) return <Empty>本站尚未接收虚构样例。</Empty>;
  return (
    <Table label="采集回执" headers={["消息 / 来源 / 延迟", "业务关联 / 接收快照", "接收状态", "后续处理"]}>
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
                <Correction data={data} writer={writer} openMessage={openMessage} m={m} />
              )}
              {replay && writer && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" disabled={writer.disabled} onClick={() => openMessage(m)}>
                    去发布
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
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
          <td className="text-[length:var(--work-label)]">{s.id}</td>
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
      label={inbox ? `已入箱 · ${rows.length} 条` : "投递记录"}
      headers={["消息 / 来源 / 延迟", "业务关联 / 接收快照", "本地收件箱 / 最近投递", "状态与历史"]}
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
        {a.recoveredAt ? "已恢复" : "未恢复"} ·{" "}
        {{ message: "采集拒收", publication: "投递失败", delay: "接收延迟" }[a.kind]}
      </p>
      <p>{a.reason}</p>
      <p>
        告警 <Time value={a.at} />
      </p>
      {a.recoveredAt && (
        <>
          <p>
            恢复 <Time value={a.recoveredAt} />
          </p>
          {a.kind === "publication" && <p>重试已送达</p>}
          {a.kind === "message" && correction && <p>纠正消息 {correction.messageNo}</p>}
          {a.kind === "delay" && correction && (
            <p>
              首条及时消息 {correction.messageNo} · 序号 {correction.sequence} · {correction.delaySeconds} 秒
            </p>
          )}
          {correction && (
            <p>
              {"recordId" in correction
                ? `${correction.recordId} · V${correction.recordVersion} · ${correction.value}`
                : `${correction.deviceId} · ${correction.date} · 日报 V${correction.dailyVersion} · 设备读数 ${correction.kwh} kWh`}
            </p>
          )}
          <p className="text-muted-foreground text-[length:var(--work-label)]">恢复编号 {a.recoveryId}</p>
        </>
      )}
    </>
  );
}

export function Alerts({ data, writer, openMessage }: Props) {
  if (!data.alerts.length) return <Empty>暂无采集或投递告警。</Empty>;
  return (
    <Table label="告警与恢复记录" headers={["消息 / 来源 / 延迟", "业务关联 / 接收快照", "原因与恢复", "处理记录"]}>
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
                {a.kind === "delay" && a.status === "open" && (
                  <>
                    <p>待同来源、同类的及时消息。重放不会恢复。</p>
                    {writer && !referencesWithdrawnTask(data, m) && (
                      <Button size="sm" variant="ghost" disabled={writer.disabled} onClick={() => openMessage(m, true)}>
                        准备及时样例
                      </Button>
                    )}
                  </>
                )}
                {a.kind === "delay" && a.status === "recovered" && <p>已收到及时消息</p>}
                {a.kind === "message" && a.status === "open" && (
                  <Correction data={data} m={m} writer={writer} openMessage={openMessage} />
                )}
                {a.kind === "message" && a.status === "recovered" && <p>原拒收回执已保留</p>}
              </td>
            </tr>
          )
        );
      })}
    </Table>
  );
}

export function Inbox({
  data,
  refresh,
  box,
  setBox,
}: {
  data: Overview;
  refresh: () => void;
  box: string;
  setBox: (next: string) => void;
}) {
  const { role } = useStation();
  const query = useResource<unknown>(role, stationPath(data.stationId, "exchange/overview/inbox"));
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
      <Publications key={box} data={data} inbox={rows} />
    </>
  );
}
