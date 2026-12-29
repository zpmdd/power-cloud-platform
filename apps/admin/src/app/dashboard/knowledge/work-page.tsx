import { type ComponentProps, useEffect, useId, useRef, useState } from "react";

import { ChevronDown, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { stationOptions } from "@/lib/station-options";

import { PageHeading } from "../_components/controls";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { businessHref } from "../_components/workspace/business";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { WorkspaceDetail } from "../_components/workspace/workspace-tabs";
import { type Defect, statuses } from "../defects/defects";
import { Choice, optionsFor } from "../defects/fields";
import { DateInfo, dateRules } from "../defects/query-controls";
import { ListTools, useTableRows } from "../organization/list-tools";
import { CaseDetail, type KnowledgeCase } from "./case-info";
import type { Category } from "./case-search";
import { childrenOf, deviceTypes, emptyQuery, matchesQuery, type Query, type WorkRow, workRows } from "./work-data";
import { WorkDetail } from "./work-detail";
import { WorkTable } from "./work-table";

export function WorkChoice(props: ComponentProps<typeof Choice>) {
  return (
    <div data-field="">
      <span>{props.label}</span>
      <Choice {...props} />
    </div>
  );
}

export function KnowledgeWork({ manage }: { manage: boolean }) {
  const { role, station, hiddenPages } = useStation();
  const menu = useMenuApplication();
  const allowOriginal =
    !hiddenPages?.includes("defects") &&
    !hiddenPages?.includes("work-defects") &&
    (!menu || menu.available.some((page) => page.url === businessHref("defects") || page.id === "defects"));
  const categories = useResource<Category[]>(role, stationPath(station.id, "knowledge/categories/manage"));
  const cases = useResource<KnowledgeCase[]>(role, stationPath(station.id, manage ? "knowledge/shares" : "knowledge"));
  const orders = useResource<Defect[]>(role, manage && allowOriginal ? stationPath(station.id, "defects") : null);
  const keywordId = useId();
  const [query, setQuery] = useState(emptyQuery);
  const [expanded, expand] = useState("");
  const [detail, select] = useState<WorkRow>();
  const [tab, setTab] = useState("list");
  const viewButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (detail || !viewButton.current) return;
    restoreButtonFocus(viewButton.current);
    viewButton.current = null;
  }, [detail]);
  const rows = workRows(station.id, manage, cases.data ?? [], orders.data ?? []);
  const types = deviceTypes(categories.data ?? [], rows);
  const results = rows.filter((row) => matchesQuery(row, query));
  const { visible, first, pager } = useTableRows(results, {});
  const invalidDates = Boolean(query.discoveredTo && query.discoveredFrom > query.discoveredTo);
  const loadingOrders = manage && allowOriginal && !orders.data && !orders.error;
  const access = role === "operator" ? "未归档工单只读" : "只读";
  const title = manage ? "缺陷共享管理" : "缺陷知识库";
  function change(next: Partial<Query>) {
    setQuery({ ...query, ...next });
    first();
  }
  function choose(deviceType: string, category = "") {
    expand(deviceType);
    change({ deviceType, category });
  }
  function close() {
    select(undefined);
    setTab("list");
  }
  function refresh() {
    close();
    categories.reload();
    cases.reload();
    orders.reload();
  }
  const deviceTypeField = (
    <WorkChoice label="设备类型" value={query.deviceType} options={types} onChange={(type) => choose(type)} />
  );
  const list = (
    <div
      className={
        manage ? "min-w-0" : "grid min-w-0 items-start gap-4 @[860px]:grid-cols-[max(236px,12rem)_minmax(0,1fr)]"
      }
    >
      {!manage && (
        <section className="panel min-w-0 px-2 py-3">
          <h2 className="panel-title px-2 pb-2">缺陷故障类别</h2>
          <div className="max-h-56 overflow-y-auto @[860px]:max-h-[70dvh]">
            <Button
              size="sm"
              variant={!query.deviceType ? "secondary" : "ghost"}
              className="w-full justify-start"
              onClick={() => choose("")}
            >
              全部设备
            </Button>
            {types.map(({ id }) => {
              const open = expanded === id;
              const children = open ? childrenOf(id, categories.data ?? [], rows) : [];
              return (
                <div key={id}>
                  <div className="flex items-center">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-expanded={open}
                      aria-label={(open ? "收起" : "展开") + id}
                      onClick={() => expand(open ? "" : id)}
                    >
                      {open ? <ChevronDown /> : <ChevronRight />}
                    </Button>
                    <Button
                      size="sm"
                      variant={query.deviceType === id ? "secondary" : "ghost"}
                      aria-pressed={query.deviceType === id}
                      className="h-auto min-w-0 flex-1 justify-start px-1.5 py-1.5 text-left wrap-anywhere whitespace-normal"
                      onClick={() => choose(id)}
                    >
                      {id}
                    </Button>
                  </div>
                  {open && (
                    <div className="ml-4 border-l pl-2">
                      {!children.length && <p className="text-muted-foreground px-2 py-1 text-xs">暂无子类</p>}
                      {children.map((child) => {
                        const active = query.deviceType === id && query.category === child.id;
                        return (
                          <Button
                            key={child.id}
                            size="sm"
                            variant={active ? "secondary" : "ghost"}
                            aria-pressed={active}
                            className="h-auto w-full justify-start px-1.5 py-1.5 text-left wrap-anywhere whitespace-normal"
                            onClick={() => choose(id, child.id)}
                          >
                            {child.name}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      <section className="panel min-w-0" data-search={manage ? "shared" : "library"}>
        <ListTools
          label={title}
          summary={manage ? "本站共享清单" : "本站已共享案例"}
          filtering={Object.values(query).some(Boolean)}
          reset={() => {
            expand("");
            change(emptyQuery);
          }}
          onSearch={first}
          refresh={refresh}
        >
          {manage && (
            <>
              <StationChoice />
              {deviceTypeField}
              <WorkChoice
                label="状态"
                value={query.status}
                onChange={(status) => change({ status })}
                options={optionsFor({ ...statuses, example: "独立案例" })}
              />
              <WorkChoice
                label="共享状态"
                value={query.shared}
                onChange={(shared) => change({ shared })}
                options={optionsFor({ true: "已共享", false: "未共享" })}
              />
            </>
          )}
          <label htmlFor={keywordId} data-field="">
            <span className="shrink-0">关键字</span>
            <Input
              id={keywordId}
              type="search"
              className="min-w-0"
              aria-label="关键字"
              placeholder={manage ? "描述、类别或位置" : "类别、设备、位置或描述"}
              value={query.keyword}
              onChange={(event) => change({ keyword: event.target.value })}
            />
          </label>
          {!manage && deviceTypeField}
          {manage && (
            <div data-field="range">
              <span>发现日期</span>
              <div className="flex min-w-0 items-center gap-1">
                <div data-dates="" className="min-w-0 flex-1">
                  <Input
                    type="date"
                    className="min-w-0"
                    aria-label="开始日期"
                    aria-description={dateRules.发现}
                    max={query.discoveredTo || "9999-12-31"}
                    value={query.discoveredFrom}
                    onChange={(e) => change({ discoveredFrom: e.target.value })}
                  />
                  <span className="text-muted-foreground">至</span>
                  <Input
                    type="date"
                    className="min-w-0"
                    aria-label="结束日期"
                    aria-description={dateRules.发现}
                    min={query.discoveredFrom}
                    value={query.discoveredTo}
                    onChange={(e) => change({ discoveredTo: e.target.value })}
                  />
                </div>
                <DateInfo kind="发现" />
              </div>
            </div>
          )}
        </ListTools>
        {!categories.data && <Pending {...categories} />}
        {manage && allowOriginal && !orders.data && <Pending {...orders} />}
        {manage && !allowOriginal && (
          <p className="text-muted-foreground px-4 pb-3 text-[length:var(--work-note)]">
            当前仅展示本站知识案例，未加载原单。
          </p>
        )}
        {orders.error && (
          <p className="text-muted-foreground px-4 pb-3 text-[length:var(--work-note)]">
            未归档工单未载入，当前仅列出本站知识案例。
          </p>
        )}
        {!cases.data && <Pending {...cases} />}
        {invalidDates && (
          <p role="alert" className="text-destructive p-4 text-sm">
            开始日期不能晚于结束日期。
          </p>
        )}
        {cases.data && !invalidDates && !loadingOrders && (
          <>
            <WorkTable
              key={JSON.stringify([query, visible.map((row) => row.id)])}
              rows={visible}
              manage={manage}
              query={query}
              refresh={refresh}
              view={(row, trigger) => {
                if (manage) viewButton.current = trigger;
                select(row);
                setTab("detail");
              }}
            />
            {pager}
          </>
        )}
      </section>
    </div>
  );
  return (
    <div className="min-w-0 space-y-4">
      <PageHeading title={title} detail={manage ? access : null} />
      {manage ? (
        <Tabs value={tab} onValueChange={setTab}>
          {detail && (
            <WorkspaceDetail title="查看缺陷详情" active={tab === "detail"} list={() => setTab("list")} close={close} />
          )}
          <TabsContent value="list" forceMount className="min-w-0 data-[state=inactive]:hidden">
            {list}
          </TabsContent>
          {detail && (
            <TabsContent value="detail" className="min-w-0">
              <WorkDetail key={detail.id} row={detail} allowOriginal={allowOriginal} close={close} refresh={refresh} />
            </TabsContent>
          )}
        </Tabs>
      ) : (
        <>
          {list}
          {detail && <CaseDetail id={detail.id} manage={false} close={close} allowOriginal={allowOriginal} />}
        </>
      )}
    </div>
  );
}

function StationChoice() {
  const { station, stations, changeNotice, update } = useStation();
  const { sites, label, selectable } = stationOptions(stations);
  return (
    <div data-field="">
      <span>电站名称</span>
      <Choice
        label="电站名称"
        value={station.id}
        required
        disabled={!!changeNotice}
        options={sites.filter((site) => selectable(site.id)).map((site) => ({ id: site.id, name: label(site) }))}
        onChange={(stationId) => {
          if (selectable(stationId)) update({ stationId });
        }}
      />
    </div>
  );
}
