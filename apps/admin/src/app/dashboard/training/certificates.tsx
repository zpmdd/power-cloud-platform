import { useState } from "react";

import { Ban, History, Pencil, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TabsContent } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ListTools } from "../organization/list-tools";
import { certificateScope, organizationChoices, statuses } from "./certificate-filters";
import { CertificateHistory, type HistoryPanel, VoidDialog } from "./certificate-history";
import { Editor, type Entry, Field, FilterChoice, Heading, useVisibleSelection } from "./shared";
import {
  CertificateMatrix,
  certificateColumns,
  type Drill,
  exportGroups,
  type Group,
  type Holder,
  Statistics,
  type Summary,
} from "./statistics";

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

const defaults = {
  personId: "",
  person: "",
  category: "",
  department: "",
  project: "",
  status: "",
  reviewFrom: "",
  reviewTo: "",
};
const emptyCatalog = { snapshot: "", choices: [] as ReturnType<typeof organizationChoices> };

export function CertificateVoidButton(
  props: ({ row: Certificate } | { selected: Certificate | undefined }) & { review: (item: Certificate) => void },
) {
  const inline = "row" in props;
  const item = inline ? props.row : props.selected;
  return (
    <Button
      type="button"
      variant={inline ? "ghost" : "outline"}
      size={inline ? "sm" : "default"}
      className="text-destructive"
      aria-haspopup="dialog"
      title={item ? `核对证件并填写作废原因 · V${item.version}` : "请只勾选一份在册证件"}
      disabled={!item}
      onClick={item && (() => props.review(item))}
    >
      {!inline && <Ban />}
      {inline ? "作废" : "作废选中项"}
    </Button>
  );
}

export function Certificates({ statistics }: { statistics: boolean }) {
  const { role, station } = useStation();
  const editable = role === "operator";
  const [group, setGroup] = useState<Group>("byCategory");
  const [filters, setFilters] = useState(defaults);
  const [separate, setSeparate] = useState(false);
  const [catalog, setCatalog] = useState(emptyCatalog);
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
  // 只复用同一台账版本中的组织候选，切换项目部不必扩大查询范围。
  let choices = request.error ? [] : catalog.choices;
  if (ledger && ledger.snapshot !== catalog.snapshot) {
    choices = organizationChoices(ledger.filters, ledger.certificates);
    if (!query.size && ledger.snapshot) setCatalog({ snapshot: ledger.snapshot, choices });
    else if (catalog !== emptyCatalog) setCatalog(emptyCatalog);
  }
  const selected = choices.find((row) => row.department === filters.department && row.project === filters.project);
  const independent = !selected && Boolean(filters.department || filters.project);
  const split = statistics || separate || independent;
  const categories = certificateColumns(ledger?.filters.category ?? []);
  const current = editable && !statistics ? (ledger?.certificates ?? []) : [];
  const selection = useVisibleSelection(current);
  if (voidItem && !current.includes(voidItem)) setVoidItem(undefined);
  const label = statistics ? "持证情况统计" : "安全持证管理";
  const pinned = new URLSearchParams(query);
  if (ledger) pinned.set("asOf", ledger.asOf);
  if (ledger?.snapshot) pinned.set("snapshot", ledger.snapshot);
  const exportQuery = new URLSearchParams(pinned);
  if (statistics) {
    exportQuery.set("groupBy", exportGroups[group]);
    exportQuery.set("includeScope", "1");
  }
  const filename = statistics ? `certificates-${exportGroups[group]}` : "certificates";
  function reviewVoid(item: Certificate) {
    if (!editor && !history && !voidItem && current.includes(item)) setVoidItem(item);
  }
  function refresh() {
    setEditor(undefined);
    setHistory(undefined);
    setDrill(undefined);
    setVoidItem(undefined);
    request.reload();
  }
  return (
    <>
      <Heading />
      <TabsContent value={statistics ? "statistics" : "certificates"} className="panel min-w-0 overflow-hidden">
        <ListTools
          key={label}
          label={label}
          summary={
            <>
              {label}
              {ledger && (
                <span className="text-muted-foreground ml-2 text-xs font-normal tabular-nums">
                  当前在册 · 去重 {ledger.summary.people} 人 · {ledger.summary.total} 份证件 · 状态计算日 {ledger.asOf}
                </span>
              )}
            </>
          }
          filtering={!!query.size}
          reset={() => setFilters(defaults)}
          refresh={refresh}
          onSearch={refresh}
          actions={
            <>
              {editable && !statistics && (
                <>
                  <Button onClick={() => setEditor({})}>
                    <Plus />
                    新增证件
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!selection.single}
                    onClick={() => setEditor({ entry: selection.single })}
                  >
                    <Pencil />
                    修改
                  </Button>
                  <CertificateVoidButton selected={selection.single} review={reviewVoid} />
                </>
              )}
              <FileButton
                key={exportQuery.toString()}
                path={`${path}/export?${exportQuery}`}
                filename={ledger ? `${station.id}-${filename}-${ledger.asOf}.csv` : "certificates.csv"}
                disabled={!ledger?.summary.total}
              />
              {!statistics && (
                <Button
                  variant="outline"
                  aria-haspopup="dialog"
                  title="查询本站已作废的证件及历史"
                  onClick={() => setHistory({ kind: "voided" })}
                >
                  <History />
                  作废记录
                </Button>
              )}
            </>
          }
        >
          <div className="grid w-full min-w-0 grid-cols-2 items-end gap-3 @2xl:grid-cols-4">
            {!split && (
              <FilterChoice
                label="部门/项目部"
                value={selected?.key ?? ""}
                options={choices.map(({ key, label }) => [key, label])}
                change={(key) => {
                  const row = choices.find((choice) => choice.key === key);
                  setFilters({ ...filters, department: row?.department ?? "", project: row?.project ?? "" });
                }}
              />
            )}
            {split &&
              (["department", "project"] as const).map((field) => (
                <FilterChoice
                  key={field}
                  label={facets[field]}
                  value={filters[field]}
                  options={(ledger?.filters[field] ?? []).map((name) => [name, name])}
                  userNamed
                  change={(value) => setFilters({ ...filters, [field]: value })}
                />
              ))}
            {(!statistics || filters.personId) && (
              <FilterChoice
                label="姓名"
                value={filters.personId}
                options={(ledger?.byPerson ?? []).map(({ person, personId }) => [personId, `${person} · ${personId}`])}
                userNamed
                change={(personId) => setFilters({ ...filters, personId })}
              />
            )}
            <FilterChoice
              label={statistics ? "证件类型" : facets.category}
              value={filters.category}
              options={(statistics ? categories : (ledger?.filters.category ?? [])).map((name) => [name, name])}
              userNamed
              change={(category) => setFilters({ ...filters, category })}
            />
            <div className="grid gap-2">
              <Label htmlFor="training-filter-person">人员姓名或编号</Label>
              <Input
                type="search"
                id="training-filter-person"
                maxLength={60}
                placeholder="姓名或人员编号"
                value={filters.person}
                onChange={(event) => setFilters({ ...filters, person: event.target.value })}
              />
            </div>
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
          </div>
          {!statistics && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="px-0"
              disabled={independent}
              onClick={() => setSeparate(!separate)}
            >
              {split ? "合并选择部门/项目部" : "分开选择部门和项目部"}
            </Button>
          )}
          {!statistics && independent && ledger && (
            <span className="text-muted-foreground text-xs">
              当前结果未列出该组合，保留独立筛选条件。清空一项后可合并选择。
            </span>
          )}
          {(!statistics || filters.personId) && (
            <p className="text-muted-foreground text-xs">姓名候选来自当前筛选结果。选择全部姓名可取消人员编号限定。</p>
          )}
        </ListTools>
        {!ledger && <Pending {...request} />}
        {ledger && (
          <>
            <p className="px-4 pb-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
              筛选范围 · {certificateScope(query)}
            </p>
            <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed">
              复审时间仅记录日期，复审状态按计算日提示。改期或作废会改变往月查询结果，无法据此还原当月台账或统计换证次数。
            </p>
            {statistics ? (
              <>
                <CertificateMatrix
                  items={ledger.certificates}
                  ledger={ledger}
                  categories={categories.filter((name) => !filters.category || filters.category === name)}
                  open={setDrill}
                />
                {ledger.summary.total > 0 && (
                  <Statistics ledger={ledger} group={group} setGroup={setGroup} open={setDrill} />
                )}
              </>
            ) : (
              <CertificateTable
                items={ledger.certificates}
                selection={editable ? selection : undefined}
                edit={editable ? (entry) => setEditor({ entry }) : undefined}
                history={(item) => setHistory({ kind: "history", id: item.id })}
                cancel={editable ? reviewVoid : undefined}
              />
            )}
            <p className="text-muted-foreground border-t px-4 py-3 text-xs leading-relaxed">
              复审日当天至提前 30 天列为即将到期，其中 7 天内单独提示。已作废证件不计入统计。
              {statistics
                ? "导出筛选范围、所选类别、部门或人员分组与合计，单组明细可在下钻后导出。如提示不支持该筛选条件，请升级服务后重试。"
                : "导出当前筛选下的证件明细。"}
            </p>
          </>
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
          <DialogDescription className="wrap-anywhere whitespace-pre-wrap">
            {station.name} · 当前在册证件明细 · 筛选范围 · {certificateScope(query)}
          </DialogDescription>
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
                去重 {data.summary.people} 人 · {data.summary.total} 份证件 · 状态计算日 {data.asOf}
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
  selection,
  edit,
  history,
  cancel,
}: {
  items: Certificate[];
  selection?: ReturnType<typeof useVisibleSelection<Certificate>>;
  edit?: (item: Certificate) => void;
  history?: (item: Certificate) => void;
  cancel?: (item: Certificate) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table" aria-label="证件台账">
        <thead>
          <tr>
            {selection && <th>{selection.header}</th>}
            <th>部门 / 项目部</th>
            <th>姓名 / 人员编号</th>
            <th>证件类别</th>
            <th>证件编号</th>
            <th>复审时间</th>
            <th>复审状态</th>
            {history && <th className="text-right">操作</th>}
          </tr>
        </thead>
        <tbody>
          {!items.length && (
            <tr>
              <td colSpan={6 + Number(!!history) + Number(!!selection)} className="text-muted-foreground text-center">
                暂无数据
              </td>
            </tr>
          )}
          {items.map((item) => (
            <tr key={item.id}>
              {selection && <td>{selection.checkbox(item, `${item.person} ${item.category} ${item.number}`)}</td>}
              <td>
                {item.department}
                <p className="text-muted-foreground text-xs">{item.project}</p>
              </td>
              <td>
                <p className="font-medium">{item.person}</p>
                <p className="text-muted-foreground text-xs">{item.personId}</p>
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
                  {cancel && <CertificateVoidButton row={item} review={cancel} />}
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
