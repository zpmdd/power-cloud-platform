import { useState } from "react";

import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TabsContent } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { CertificateHistory, type HistoryPanel, VoidDialog } from "./certificate-history";
import { choiceLabel, Editor, type Entry, Field, Heading } from "./shared";
import { type Drill, exportGroups, type Group, type Holder, Statistics, type Summary } from "./statistics";

const statuses = { valid: "有效", due: "即将到期", expired: "已过期" };
const facets = { department: "部门", project: "项目部", category: "证件类别" };
type Facet = keyof typeof facets;
type Certificate = Entry &
  Holder & {
    number: string;
    category: string;
    reviewDate: string;
    daysToReview: number;
    status: keyof typeof statuses;
    urgent: boolean;
  };
type Ledger = Summary & {
  asOf: string;
  snapshot?: string;
  certificates: Certificate[];
  filters: Record<Facet, string[]>;
};

const defaults = { person: "", category: "", department: "", project: "", status: "", reviewFrom: "", reviewTo: "" };

export function Certificates({ statistics }: { statistics: boolean }) {
  const { role, station } = useStation();
  const editable = role === "operator";
  const [group, setGroup] = useState<Group>("byCategory");
  const [filters, setFilters] = useState(defaults);
  const [editor, setEditor] = useState<{ entry?: Certificate }>();
  const [drill, setDrill] = useState<Drill>();
  const [history, setHistory] = useState<HistoryPanel>();
  const [voidItem, setVoidItem] = useState<Certificate>();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) query.set(key, value.trim());
  }
  const path = stationPath(station.id, "training/certificates");
  const request = useResource<Ledger>(role, path + (query.size ? `?${query}` : ""));
  const ledger = request.data;
  const pinned = new URLSearchParams(query);
  if (ledger) pinned.set("asOf", ledger.asOf);
  if (ledger?.snapshot) pinned.set("snapshot", ledger.snapshot);
  const exportQuery = new URLSearchParams(pinned);
  if (statistics) exportQuery.set("groupBy", exportGroups[group]);
  const filename = statistics ? `certificates-${exportGroups[group]}` : "certificates";
  function refresh() {
    setEditor(undefined);
    setHistory(undefined);
    setDrill(undefined);
    setVoidItem(undefined);
    request.reload();
  }
  return (
    <>
      <Heading reload={refresh}>
        {!statistics && (
          <Button variant="outline" onClick={() => setHistory({ kind: "voided" })}>
            作废记录
          </Button>
        )}
        <FileButton
          key={exportQuery.toString()}
          path={`${path}/export?${exportQuery}`}
          filename={ledger ? `${station.id}-${filename}-${ledger.asOf}.csv` : "certificates.csv"}
          disabled={!ledger?.summary.total}
        />
        {editable && !statistics && (
          <Button onClick={() => setEditor({})}>
            <Plus />
            新增证件
          </Button>
        )}
      </Heading>
      <TabsContent value={statistics ? "statistics" : "certificates"} className="min-w-0 space-y-4">
        <div className="panel grid grid-cols-2 items-end gap-3 p-4 @2xl:grid-cols-4">
          <div className="grid gap-2">
            <Label htmlFor="training-filter-person">人员</Label>
            <Input
              type="search"
              id="training-filter-person"
              maxLength={60}
              placeholder="姓名或人员编号"
              value={filters.person}
              onChange={(event) => setFilters({ ...filters, person: event.target.value })}
            />
          </div>
          {(Object.keys(facets) as Facet[]).map((field) => (
            <FilterChoice
              key={field}
              label={facets[field]}
              value={filters[field]}
              options={(ledger?.filters[field] ?? []).map((name) => [name, name])}
              userNamed
              change={(value) => setFilters({ ...filters, [field]: value })}
            />
          ))}
          <FilterChoice
            label="复审状态"
            value={filters.status}
            options={Object.entries(statuses)}
            change={(status) => setFilters({ ...filters, status })}
          />
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="training-review-from">复审日期起</Label>
            <Input
              type="date"
              id="training-review-from"
              value={filters.reviewFrom}
              max={filters.reviewTo || "9999-12-31"}
              min="1000-01-01"
              onChange={(e) => setFilters({ ...filters, reviewFrom: e.target.value })}
            />
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="training-review-to">复审日期止</Label>
            <Input
              type="date"
              id="training-review-to"
              value={filters.reviewTo}
              min={filters.reviewFrom || "1000-01-01"}
              max="9999-12-31"
              onChange={(e) => setFilters({ ...filters, reviewTo: e.target.value })}
            />
          </div>
          <Button variant="outline" disabled={!query.size} onClick={() => setFilters(defaults)}>
            重置筛选
          </Button>
        </div>
        {!ledger && <Pending {...request} />}
        {ledger && (
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-baseline justify-between gap-2 p-4">
              <h2 className="panel-title">{statistics ? "持证情况统计" : "安全持证管理"}</h2>
              <span className="text-muted-foreground text-xs tabular-nums">
                当前在册 {ledger.summary.people} 人 · {ledger.summary.total} 证 · 状态计算日 {ledger.asOf}
              </span>
            </div>
            <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed">
              复审日期只筛选当前在册证件。改期或作废会改变往月查询结果，无法据此还原当月台账或统计换证次数。
            </p>
            {!ledger.summary.total && <Empty>未找到符合条件的证件</Empty>}
            {ledger.summary.total > 0 &&
              (statistics ? (
                <Statistics ledger={ledger} group={group} setGroup={setGroup} open={setDrill} />
              ) : (
                <CertificateTable
                  items={ledger.certificates}
                  edit={editable ? (entry) => setEditor({ entry }) : undefined}
                  history={(item) => setHistory({ kind: "history", id: item.id })}
                  cancel={editable ? setVoidItem : undefined}
                />
              ))}
            <p className="text-muted-foreground border-t px-4 py-3 text-xs leading-relaxed">
              复审日当天至提前 30 天列为即将到期，其中 7 天内单独提示。已作废证件不计入统计。
              {statistics ? "导出当前分组与合计，单组明细可在下钻后导出。" : "导出当前筛选下的证件明细。"}
            </p>
          </section>
        )}
      </TabsContent>
      {statistics && drill && (
        <Details drill={drill} path={path} pinned={pinned} close={() => setDrill(undefined)} refresh={refresh} />
      )}
      {history && <CertificateHistory panel={history} path={path} close={() => setHistory(undefined)} />}
      {editable && voidItem && (
        <VoidDialog item={voidItem} path={path} close={() => setVoidItem(undefined)} refresh={refresh} />
      )}
      {editable && editor && (
        <Editor
          kind="certificates"
          entry={editor.entry}
          close={() => setEditor(undefined)}
          refresh={refresh}
          saved={() => {
            setFilters(defaults);
            refresh();
          }}
        >
          <Field name="personId" label="人员编号" defaultValue={editor.entry?.personId} placeholder="如 DEMO-01" />
          <Field name="person" label="姓名" defaultValue={editor.entry?.person} />
          <Field name="department" label="部门" defaultValue={editor.entry?.department ?? filters.department} />
          <Field name="project" label="项目部" defaultValue={editor.entry?.project ?? filters.project} />
          <Field name="category" label="证件类别" defaultValue={editor.entry?.category ?? filters.category} />
          <Field name="number" label="证件编号" defaultValue={editor.entry?.number} placeholder="如 DEMO-C01" />
          <Field
            name="reviewDate"
            type="date"
            label="复审日期"
            min="1000-01-01"
            max="9999-12-31"
            defaultValue={editor.entry?.reviewDate}
          />
          <p className="text-muted-foreground self-end text-xs leading-relaxed">
            同一人员的各类证件共用人员编号。编号以字母或数字开头，可含点、短横线和下划线。
          </p>
        </Editor>
      )}
    </>
  );
}

function FilterChoice({
  label,
  value,
  options,
  userNamed,
  change,
}: {
  label: string;
  value: string;
  options: [string, string][];
  userNamed?: boolean;
  change: (next: string) => void;
}) {
  const all = `全部${label}`;
  const choices = value && !options.some(([id]) => id === value) ? [[value, value], ...options] : options;
  const items = choices.map(([id, name]) => ({ id, name, text: userNamed ? choiceLabel(name) : name }));
  const selected = items.find((item) => item.id === value)?.text ?? all;
  return (
    <div className="grid min-w-0 gap-2">
      <span className="text-sm leading-none font-medium">{label}</span>
      <Select value={`v${value}`} onValueChange={(next) => change(next.slice(1))}>
        <SelectTrigger
          aria-label={label}
          title={selected}
          className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
        >
          <SelectValue>
            <span className="truncate whitespace-pre">{selected}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
          <SelectItem value="v" title={all}>
            {all}
          </SelectItem>
          {items.map(({ id, name, text }) => (
            <SelectItem
              key={id}
              value={`v${id}`}
              textValue={name}
              title={text}
              className="wrap-anywhere whitespace-pre-wrap"
            >
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Details({
  drill,
  path,
  pinned,
  close,
  refresh,
}: {
  drill: Drill;
  path: string;
  pinned: URLSearchParams;
  close: () => void;
  refresh: () => void;
}) {
  const { role, station } = useStation();
  const query = new URLSearchParams(pinned);
  for (const [key, value] of Object.entries(drill.criteria)) query.set(key, value);
  const request = useResource<Ledger>(role, `${path}?${query}`);
  const data = request.data;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="pr-5 leading-snug wrap-anywhere">{drill.label}</DialogTitle>
          <DialogDescription>{station.name} · 当前在册证件明细 · 沿用统计筛选条件</DialogDescription>
        </DialogHeader>
        {!data &&
          (request.error ? (
            <div role="alert" className="text-destructive flex flex-wrap items-center gap-3">
              {request.error}
              <Button variant="outline" size="sm" onClick={refresh}>
                刷新统计
              </Button>
            </div>
          ) : (
            <Pending {...request} />
          ))}
        {data && (
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {data.summary.people} 人 · {data.summary.total} 证 · 状态计算日 {data.asOf}
              </span>
              <FileButton
                path={`${path}/export?${query}`}
                filename={`${station.id}-certificates-${data.asOf}.csv`}
                disabled={!data.summary.total}
              />
            </div>
            {data.summary.total ? <CertificateTable items={data.certificates} /> : <Empty>暂无证件明细</Empty>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CertificateTable({
  items,
  edit,
  history,
  cancel,
}: {
  items: Certificate[];
  edit?: (item: Certificate) => void;
  history?: (item: Certificate) => void;
  cancel?: (item: Certificate) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table" aria-label="证件台账">
        <thead>
          <tr>
            <th>姓名 / 人员编号</th>
            <th>部门 / 项目部</th>
            <th>证件类别</th>
            <th>证件编号</th>
            <th>复审日期</th>
            <th>复审状态</th>
            {history && <th className="text-right">操作</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <p className="font-medium">{item.person}</p>
                <p className="text-muted-foreground text-xs">{item.personId}</p>
              </td>
              <td>
                {item.department}
                <p className="text-muted-foreground text-xs">{item.project}</p>
              </td>
              <td>{item.category}</td>
              <td>{item.number}</td>
              <td>{item.reviewDate}</td>
              <td>
                <ReviewStatus item={item} />
              </td>
              {history && (
                <td className="text-right">
                  <Button variant="ghost" size="sm" onClick={() => history(item)}>
                    历史
                  </Button>
                  {edit && (
                    <Button variant="ghost" size="sm" className="text-(--series-primary)" onClick={() => edit(item)}>
                      修改
                    </Button>
                  )}
                  {cancel && (
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => cancel(item)}>
                      作废
                    </Button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReviewStatus({ item }: { item: Certificate }) {
  const days = item.daysToReview;
  let hint = `剩 ${days} 天`;
  if (days < 0) hint = `逾期 ${Math.abs(days)} 天`;
  if (days === 0) hint = "今日复审";
  let color = "text-(--series-secondary)";
  if (item.status === "due") color = "text-amber-700 dark:text-amber-400";
  if (item.status === "expired" || item.urgent) color = "text-destructive";
  return (
    <span className={color}>
      {statuses[item.status]}
      <span className="ml-1.5 text-xs">
        {hint}
        {item.urgent && " · 7 天内"}
      </span>
    </span>
  );
}
