"use client";

import { useEffect, useState } from "react";

import dynamic from "next/dynamic";

import { History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { FileButton, PageHeading } from "../_components/controls";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { ListTools } from "../organization/list-tools";
import {
  ArchiveFilters,
  archiveExportParams,
  archiveQuery,
  initialFilters,
  matchesArchive,
  type Ticket,
  ticketCsvName,
} from "./archive-filters";
import {
  Archive,
  ArchiveFields,
  type ArchiveView,
  archiveView,
  type RegistrationView,
  SelectionNav,
  useArchiveTable,
} from "./archive-list";
import { AttachmentTile, type TicketAttachment } from "./attachment-preview";
import { RegistrationDialog } from "./registration-dialog";
import { archiveOnly, type RegistrationList, rowKey, validRegistrations } from "./registrations";

const Drills = dynamic(() => import("./_drills/drills"), {
  loading: () => <p role="status">正在加载本机虚构演练，不构成作业许可。</p>,
});

type Detail = Ticket & { stationName: string; attachment: TicketAttachment };
type FilterOptions = { data?: string[]; unsupported?: boolean; error?: string };

// 旧服务按档案编号查找 filters。保留 HTTP 状态，避免仅据错误文字回落。
function useFilterOptions(role: Role, path: string | null, label: string) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<FilterOptions & { revision: number }>({ revision: 0 });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const finish = (result: FilterOptions) => {
      if (!controller.signal.aborted) setState({ ...result, revision });
    };
    void jsonRequest<unknown>(role, path, controller.signal).then(
      (data) => {
        if (Array.isArray(data) && data.every((name) => typeof name === "string" && name.trim())) finish({ data });
        else finish({ error: `返回的${label}清单格式无效` });
      },
      (error) => {
        if (error instanceof ApiError && error.status === 404 && error.message === "档案不存在") {
          finish({ unsupported: true });
        } else {
          finish({ error: errorMessage(error) || `${label}接口未返回错误说明` });
        }
      },
    );
    return () => controller.abort();
  }, [role, path, label, revision]);
  return { ...(state.revision === revision ? state : undefined), reload: () => setRevision((value) => value + 1) };
}

type SourceView = ArchiveView | { reference: Pick<Ticket, "id" | "type">; trigger: HTMLButtonElement };

function TicketDialog({ view, onClose }: { view: SourceView; onClose: (item?: Ticket) => void }) {
  const [index, setIndex] = useState(0);
  const item = "items" in view ? view.items[index] : undefined;
  const close = () => onClose(item);
  const { station, role } = useStation();
  const { id, type } = "reference" in view ? view.reference : view.items[index];
  const path = stationPath(station.id, `tickets/${encodeURIComponent(id)}`);
  const detail = useResource<Detail>(role, path);
  const data = detail.data;
  const invalid =
    data !== undefined &&
    (!data ||
      data.stationId !== station.id ||
      data.id !== id ||
      data.type !== type ||
      (item
        ? data.status !== item.status ||
          data.archivedOn !== item.archivedOn ||
          data.title !== item.title ||
          (data.project ?? null) !== (item.project ?? null) ||
          (data.completedAt ?? null) !== (item.completedAt ?? null) ||
          (data.subtype ?? null) !== (item.subtype ?? null) ||
          (data.businessStatus ?? null) !== (item.businessStatus ?? null) ||
          (data.qualified ?? null) !== (item.qualified ?? null) ||
          (data.remark ?? null) !== (item.remark ?? null)
        : !matchesArchive(data, station.id, new URLSearchParams(), false)) ||
      typeof data.stationName !== "string" ||
      !data.attachment ||
      !data.attachment.id ||
      !data.attachment.filename ||
      !Number.isSafeInteger(data.attachment.pageCount) ||
      data.attachment.pageCount < 1);
  const ticket = invalid ? undefined : data;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        onCloseAutoFocus={
          "reference" in view ? (event) => restoreButtonFocus(view.trigger, event) : view.onCloseAutoFocus
        }
        className="max-h-[94dvh] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-3 sm:max-w-3xl sm:p-4"
      >
        <DialogHeader className="pr-6">
          <DialogTitle>查看两票管理</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {id} · {ticket?.title ?? station.name} · 虚构档案，仅供查阅
          </DialogDescription>
        </DialogHeader>
        {"items" in view && <SelectionNav index={index} total={view.items.length} change={setIndex} />}
        {ticket ? (
          <>
            <ArchiveFields ticket={ticket} />
            {ticket.status === "voided" && (
              <p className="text-muted-foreground text-xs">该虚构档案已标记作废，保留原附件以供回查。</p>
            )}
            <AttachmentTile attachment={ticket.attachment} ticketPath={path} />
            <p className="text-sm wrap-anywhere whitespace-pre-wrap">
              <span className="text-muted-foreground mr-4">备注</span>
              {ticket.remark ?? <span className="sr-only">未提供</span>}
            </p>
          </>
        ) : (
          <Pending
            error={invalid ? "档案详情与清单不符，已停止预览。请重试或返回清单刷新。" : detail.error}
            reload={detail.reload}
          />
        )}
        <Button variant="outline" className="justify-self-center" onClick={close}>
          关闭
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function TicketArchive() {
  const { station, role, month, update } = useStation();
  const management = useBusinessView() === "tickets";
  const [selection, setFilters] = useState<typeof initialFilters | undefined>(undefined);
  const [viewing, setViewing] = useState<SourceView>();
  const [registration, setRegistration] = useState<RegistrationView>();
  const [saved, setSaved] = useState<{ id: string; version: number }>();
  const [recent, setRecent] = useState<Ticket>();
  const path = stationPath(station.id, "tickets");
  const projects = useFilterOptions(role, `${path}/filters/projects`, "项目部");
  const subtypes = useFilterOptions(role, management ? `${path}/filters/subtypes` : null, "细分票种");
  const defaults = management && !projects.unsupported ? { ...initialFilters, mode: "completed" } : initialFilters;
  const filters = selection ?? defaults;
  const checkingProjects = !projects.data && !projects.unsupported && !projects.error;
  const unsupported =
    (projects.unsupported && (filters.mode === "completed" || filters.project !== "all")) ||
    ((projects.unsupported || subtypes.unsupported) && filters.subtype.length > 0);
  const { query, hint, error } = unsupported ? {} : archiveQuery(filters, month, management);
  const includeSources = filters.source !== "local";
  const sourceOnly = archiveOnly(filters);
  const includeLocal = management && filters.source !== "archive" && !sourceOnly;
  const list = useResource<Ticket[]>(role, query && includeSources ? `${path}?${query}` : null);
  const local = useResource<RegistrationList>(role, management ? `${path}/local/registrations` : null);
  const localInvalid = local.data !== undefined && !validRegistrations(local.data, station.id);
  const registrations = localInvalid ? undefined : local.data?.items;
  const localError = localInvalid ? "本站登记清单格式不符" : local.error;
  const params = new URLSearchParams(query);
  const capabilityConflict =
    projects.unsupported &&
    Array.isArray(list.data) &&
    list.data.some((row) => row && (row.project !== undefined || row.completedAt !== undefined));
  const legacy = Boolean(projects.unsupported && !capabilityConflict);
  const projectError = capabilityConflict ? "项目部接口与档案字段不一致" : projects.error;
  // 只有早期没有状态字段的清单需要等待版本确认。正常清单可先查阅。
  const waitingForStatus =
    checkingProjects && Array.isArray(list.data) && list.data.some((row) => row && row.status === undefined);
  const invalid =
    !waitingForStatus &&
    list.data !== undefined &&
    (!Array.isArray(list.data) ||
      list.data.some((row) => !matchesArchive(row, station.id, params, legacy)) ||
      new Set(list.data.map((row) => row.id)).size !== list.data.length);
  const rows = invalid || waitingForStatus ? undefined : list.data;
  const ready = !!query && (includeSources ? !!rows : !!registrations);
  const partial = includeLocal && !registrations;
  const table = useArchiveTable(filters, rows, ready ? registrations : undefined);
  const missingStatus = rows?.some((row) => row.status === undefined);
  const includeBusiness = management && !legacy && Boolean(subtypes.data);
  const exportParams = archiveExportParams(params, legacy, includeBusiness);
  const exportPath = `${path}/export?${exportParams}`;
  const canExport = Boolean(
    query &&
      rows?.length &&
      !missingStatus &&
      (legacy || projects.data) &&
      (!management || includeBusiness || legacy || subtypes.unsupported),
  );
  const filtered = filters.source !== "all" || query !== archiveQuery(defaults, month, management).query;
  let empty = filters.mode === "month" ? "该站本月暂无两票档案。" : "该站暂无两票档案。";
  if (filtered) empty = "没有符合筛选条件的档案。";
  if (partial) empty = "来源档案无匹配，本地登记尚未核清。";
  if (!includeSources && sourceOnly) empty = "请清除原票专用条件或将资料来源切换为全部来源。";
  function change(next?: typeof initialFilters) {
    table.first();
    setFilters(next);
  }
  function reloadRows() {
    list.reload();
    if (management) local.reload();
  }
  function refresh() {
    reloadRows();
    projects.reload();
    if (management) subtypes.reload();
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="两票档案"
        detail={
          management
            ? `${station.name} · 来源档案只读 · 本地登记仅供虚构资料检索，不构成作业许可`
            : `${station.name} · 只读 · 虚构样例仅供查阅`
        }
      >
        {management && (
          <span className="text-muted-foreground text-sm">
            仅导出来源档案（{includeSources ? (rows?.length ?? "—") : 0}）
          </span>
        )}
        <FileButton
          key={canExport ? exportPath : "disabled"}
          path={exportPath}
          filename={ticketCsvName(station.id, exportParams, { legacy })}
          disabled={!canExport}
        />
      </PageHeading>
      <section className="panel overflow-hidden">
        <ListTools
          label="两票清单"
          summary={
            management
              ? `本地登记 ${includeLocal ? (table.localCount ?? "—") : "不计"} · 来源档案 ${includeSources ? (rows?.length ?? "—") : "不计"}`
              : "两票档案 · 按归档日期降序"
          }
          filtering={filtered}
          refresh={refresh}
          onSearch={() => {
            table.first();
            reloadRows();
          }}
          reset={() => {
            change();
            reloadRows();
          }}
          actions={
            recent &&
            !invalid &&
            !list.error && (
              <Button
                size="sm"
                variant="ghost"
                className="text-(--series-primary)"
                onClick={(event) => setViewing(archiveView([recent], event.currentTarget))}
              >
                <History />
                回看 {recent.id}
              </Button>
            )
          }
        >
          <ArchiveFilters
            filters={filters}
            projects={projects.data}
            subtypes={legacy ? undefined : subtypes.data}
            legacy={legacy}
            change={change}
            management={management}
          />
        </ListTools>
        {management && (
          <p className="text-muted-foreground px-4 pb-3 text-xs">
            {sourceOnly
              ? "档案状态、细分票种、归档及完成日期条件仅适用于来源档案，不含本地登记。"
              : "本地登记按首次登记时间倒序，来源档案按归档日倒序。编号回查匹配各自的登记号或原票号。"}
          </p>
        )}
        {saved && (
          <div role="status" className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm wrap-anywhere">
            最近核实保存的登记 {saved.id} · V{saved.version}
            <Button
              size="sm"
              variant="outline"
              onClick={() => change({ ...defaults, source: "local", mode: "number", number: saved.id })}
            >
              按登记号查看
            </Button>
          </div>
        )}
        {includeSources && filters.mode === "completed" && !legacy && (
          <p className="text-muted-foreground px-4 pb-3 text-xs leading-relaxed">
            {management && !filters.completedFrom && !filters.completedTo
              ? "未选完成日期时不限归档月份，也可查询未记录完成时间的档案。"
              : "按东八区完成时间查询，不限归档月份。时刻留空时包含当天全部记录，未记录完成时间的档案不参与筛选。"}
          </p>
        )}
        {includeSources && includeBusiness && (
          <p className="text-muted-foreground px-4 pb-3 text-xs">
            业务状态和合格栏按虚构档案原值展示。导出含细分票种、业务状态、合格和备注。
          </p>
        )}
        {canExport && (params.has("project") || params.has("q") || params.has("number") || params.has("subtype")) && (
          <p className="text-muted-foreground px-3 pb-3 text-xs @xl:px-5">
            文件名用短标识区分项目部、细分票种、编号和关键词，不显示这些筛选内容的原文。
          </p>
        )}
        {legacy && (
          <p role="status" className="text-muted-foreground px-3 pb-3 text-sm @xl:px-5">
            旧版服务不支持按项目部或完成时间查询。
            {unsupported && "请重置筛选后再查询。"}
            {missingStatus && "服务未提供档案状态，无法导出。"}
            {canExport && "导出沿用原有 8 列，不含项目部和完成时间。"}
          </p>
        )}
        {management && !legacy && subtypes.unsupported && (
          <p role="status" className="text-muted-foreground px-4 pb-3 text-sm">
            当前服务仅支持票种大类，导出沿用原有 10 列。{unsupported && "请重置筛选后再查询。"}
          </p>
        )}
        {management && !legacy && subtypes.error && (
          <Pending error={`细分票种加载失败（${subtypes.error}），暂时无法导出。请重试。`} reload={subtypes.reload} />
        )}
        {projectError && (
          <Pending error={`项目部选项加载失败（${projectError}），暂时无法导出。请重试。`} reload={projects.reload} />
        )}
        {error && (
          <p className="text-destructive px-4 pb-4 text-sm" role="alert">
            {error}
          </p>
        )}
        {hint && <Empty>{hint}</Empty>}
        {management && !registrations && !localError && (
          <p role="status" className="text-muted-foreground px-4 pb-3 text-sm">
            正在读取本地登记…{partial && rows && "暂仅显示来源档案。"}
          </p>
        )}
        {management && localError && (
          <Pending error={`本地登记暂不可用（${localError}）。来源档案仍可单独查询。`} reload={local.reload} />
        )}
        {query && includeSources && !rows && (
          <Pending
            error={
              invalid ? "档案的站点、票种、状态、日期或其他信息与查询不符，已停止展示和导出。请重试。" : list.error
            }
            reload={list.reload}
          />
        )}
        {(management || table.total > 0) && (
          <Archive
            key={JSON.stringify([filters.source, query, table.visible.map(rowKey)])}
            items={table.visible}
            stationName={station.name}
            open={setViewing}
            local={
              management
                ? { writable: role === "operator" && !!registrations && ready, show: setRegistration }
                : undefined
            }
          />
        )}
        {ready && !table.total && (
          <Empty>
            {empty}
            {filtered && (
              <Button size="sm" variant="outline" onClick={() => change()}>
                清空筛选
              </Button>
            )}
            {!filtered && filters.mode === "month" && month !== "2026-11" && (
              <Button size="sm" variant="outline" onClick={() => update({ month: "2026-11" })}>
                查看 2026 年 11 月样例
              </Button>
            )}
          </Empty>
        )}
        {ready && (!partial || table.total > 0) && table.pager}
      </section>
      {management && registration && (
        <RegistrationDialog
          view={registration}
          projects={projects.data}
          close={() => setRegistration(undefined)}
          refresh={local.reload}
          openSource={(reference, trigger) => setViewing({ reference, trigger })}
          saved={(receipt, latest) => {
            local.replace(latest);
            setSaved({ id: receipt.current.registrationId, version: receipt.savedVersion });
          }}
        />
      )}
      {viewing && (
        <TicketDialog
          view={viewing}
          onClose={(item) => {
            if (item) setRecent(item);
            setViewing(undefined);
          }}
        />
      )}
    </div>
  );
}

export default function Page() {
  const { station, role, username, actorId } = useStation();
  return <TicketTabs key={JSON.stringify([station.id, role, username, actorId])} />;
}

function TicketTabs() {
  const { mayLeave } = useStation();
  const [tab, setTab] = useState("archive");
  return (
    <Tabs value={tab} onValueChange={(next) => mayLeave() && setTab(next)} className="gap-4">
      <TabsList aria-label="两票档案">
        <TabsTrigger value="archive">档案查询</TabsTrigger>
        <TabsTrigger value="drills">流程演练</TabsTrigger>
      </TabsList>
      <TabsContent value="archive" className="min-w-0">
        <TicketArchive />
      </TabsContent>
      <TabsContent value="drills" className="min-w-0">
        {tab === "drills" && <Drills />}
      </TabsContent>
    </Tabs>
  );
}
