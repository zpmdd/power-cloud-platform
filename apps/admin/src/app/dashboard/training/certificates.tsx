import { useState } from "react";

import { Ban, History, Info, Pencil, Plus } from "lucide-react";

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
import { TabsContent } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { FileButton } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ListTools, RowInfo } from "../organization/list-tools";
import { RowCommand, RowMore } from "../safety/_components/row-more";
import { certificateScope, organizationChoices, statuses } from "./certificate-filters";
import { CertificateHistory, type HistoryPanel, VoidDialog } from "./certificate-history";
import { Editor, type Entry, Field, FilterChoice, useVisibleSelection } from "./shared";
import {
  CertificateGroups,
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
type VoidTarget = { item: Certificate; trigger: HTMLButtonElement };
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
  props: ({ row: Certificate } | { selected: Certificate | undefined }) & { review: (target: VoidTarget) => void },
) {
  const inline = "row" in props;
  const item = inline ? props.row : props.selected;
  return (
    <RowCommand
      type="button"
      variant={inline ? "ghost" : "outline"}
      size={inline ? "sm" : "default"}
      className="text-destructive"
      aria-haspopup="dialog"
      title={item ? `核对证件并填写作废原因 · V${item.version}` : "请只勾选一份在册证件"}
      disabled={!item}
      choose={item && ((trigger) => props.review({ item, trigger }))}
    >
      {!inline && <Ban />}
      {inline ? "作废" : "作废选中项"}
    </RowCommand>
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
  const [voidTarget, setVoidTarget] = useState<VoidTarget>();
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
  if (voidTarget && !current.includes(voidTarget.item)) setVoidTarget(undefined);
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
  const organizationMode = !statistics && (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="px-0"
      aria-label={split ? "合并选择部门和项目部" : "分开选择部门和项目部"}
      disabled={independent}
      onClick={() => setSeparate(!separate)}
    >
      {split ? "合并选择" : "分开选择"}
    </Button>
  );
  function reviewVoid(target: VoidTarget) {
    if (!editor && !history && !voidTarget && current.includes(target.item)) setVoidTarget(target);
  }
  function refresh() {
    setEditor(undefined);
    setHistory(undefined);
    setDrill(undefined);
    setVoidTarget(undefined);
    request.reload();
  }
  return (
    <>
      <TabsContent value={statistics ? "statistics" : "certificates"} className="panel min-w-0 overflow-hidden">
        <ListTools
          key={label}
          label={label}
          summary={
            <span className="text-(length:--work-body) tabular-nums">
              在册 {ledger?.summary.total ?? "—"} 份 · 去重 {ledger?.summary.people ?? "—"} 人
              {ledger && <span className="text-muted-foreground ml-3 font-normal">状态计算日 {ledger.asOf}</span>}
            </span>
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
              {statistics && !!ledger?.summary.total && <CertificateGroups group={group} setGroup={setGroup} />}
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
          columns={
            <RowInfo label="持证统计口径" icon={<Info aria-hidden />}>
              <p>按当前在册证件统计，含过期证件。人数按站内人员编号去重。</p>
              <p>即将到期含复审日及此前 30 天，7 天内为其中一部分。</p>
            </RowInfo>
          }
        >
          {!split ? (
            <FilterChoice
              label="部门/项目部"
              labelAction={organizationMode}
              value={selected?.key ?? ""}
              options={choices.map(({ key, label }) => [key, label])}
              change={(key) => {
                const row = choices.find((choice) => choice.key === key);
                setFilters({ ...filters, department: row?.department ?? "", project: row?.project ?? "" });
              }}
            />
          ) : (
            <FilterChoice
              label={facets.department}
              labelAction={organizationMode}
              value={filters.department}
              options={(ledger?.filters.department ?? []).map((name) => [name, name])}
              userNamed
              change={(department) => setFilters({ ...filters, department })}
            />
          )}
          {split && (
            <FilterChoice
              label={facets.project}
              value={filters.project}
              options={(ledger?.filters.project ?? []).map((name) => [name, name])}
              userNamed
              change={(project) => setFilters({ ...filters, project })}
            />
          )}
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
          <div data-field="">
            <Label htmlFor="training-filter-person">人员姓名或编号</Label>
            <Input
              type="search"
              id="training-filter-person"
              maxLength={60}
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
          <div data-field="">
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
          <div data-field="">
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
        </ListTools>
        {!statistics && independent && ledger && (
          <p className="text-muted-foreground px-4 pb-3 text-sm">当前组合不在清单中，保留独立筛选。</p>
        )}
        {!ledger && <Pending {...request} />}
        {ledger && (
          <>
            {query.size > 0 && (
              <p className="px-4 pb-3 text-sm wrap-anywhere whitespace-pre-wrap">
                筛选范围 · {certificateScope(query)}
              </p>
            )}
            {statistics ? (
              <>
                {ledger.summary.total > 0 && (
                  <Statistics key={ledger.snapshot} ledger={ledger} group={group} open={setDrill} />
                )}
                <CertificateMatrix
                  items={ledger.certificates}
                  ledger={ledger}
                  categories={categories.filter((name) => !filters.category || filters.category === name)}
                  open={setDrill}
                />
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
          </>
        )}
      </TabsContent>
      {statistics && drill && (
        <Details drill={drill} path={path} pinned={pinned} close={() => setDrill(undefined)} refresh={refresh} />
      )}
      {history && <CertificateHistory panel={history} path={path} close={() => setHistory(undefined)} />}
      {editable && voidTarget && (
        <VoidDialog {...voidTarget} path={path} close={() => setVoidTarget(undefined)} refresh={refresh} />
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
          <details className="min-w-0 self-end text-sm">
            <summary className="cursor-pointer py-2 font-medium">编号规则</summary>
            <p>同一人员共用人员编号。两种编号均以字母或数字开头，可含点、短横线和下划线。</p>
          </details>
        </Editor>
      )}
    </>
  );
}

export function certificateDrillText(
  station: string,
  drill: Drill,
  query: URLSearchParams,
  data?: Pick<Ledger, "summary" | "asOf">,
) {
  // 人员筛选也可带入部门、类别和矩阵，只有人员行的标题已标明本人。
  const { personId } = drill.criteria;
  const personInTitle = !!personId && query.get("personId") === personId && drill.label.includes(` · ${personId} · `);
  const description = [station, certificateScope(query, personInTitle)].filter(Boolean).join(" · ");
  if (!data) return { description };
  const { total, people } = data.summary;
  const headcount = personInTitle && people === 1 ? "" : ` · 去重 ${people} 人`;
  return { description, summary: `${total} 份证件${headcount} · 状态计算日 ${data.asOf}` };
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
  const text = certificateDrillText(station.name, drill, query, data);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{drill.label}</DialogTitle>
          <DialogDescription className="wrap-anywhere whitespace-pre-wrap">{text.description}</DialogDescription>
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
              <span>{text.summary}</span>
              <FileButton
                path={`${path}/export?${query}`}
                filename={`${station.id}-certificates-${data.asOf}.csv`}
                disabled={!data.summary.total}
              />
            </div>
            {data.summary.total ? <CertificateTable items={data.certificates} /> : <Empty>暂无证件明细</Empty>}
          </div>
        )}
        <DialogFooter showCloseButton />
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
  cancel?: (target: VoidTarget) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table data-ledger="" className="data-table" aria-label="证件台账">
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
                  {cancel && (
                    <RowMore label={`${item.person} · ${item.number}`}>
                      <CertificateVoidButton row={item} review={cancel} />
                    </RowMore>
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
