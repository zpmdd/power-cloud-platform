import { useLayoutEffect, useRef, useState } from "react";

import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { DirectoryAction, DirectoryMore } from "../organization/directory-actions";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { CategoryEditor } from "./category-editor";
import {
  type Category,
  type CategoryRevision,
  categoryPath,
  categoryStatus,
  type Defect,
  type ManagedCategory,
  type RemovedCategory,
} from "./defects";
import { Choice } from "./fields";

const events = { seed: "初始样例", create: "新增", update: "变更", remove: "移出目录" };

type CategoryRef = Pick<Category, "id" | "name" | "deviceType">;

export function CategoryHistory({
  item,
  back,
  stationId,
}: {
  item: CategoryRef;
  back?: () => void;
  stationId?: string;
}) {
  const { station, stations, role, actorId } = useStation();
  const source = stationId === undefined ? station : stations.find((entry) => entry.id === stationId);
  const history = useResource<CategoryRevision[]>(
    role,
    source ? `${categoryPath(source.id, item.id)}/history` : null,
    actorId,
  );
  return (
    <>
      <DialogHeader>
        <DialogTitle>类别变更历史</DialogTitle>
        <DialogDescription className="[overflow-wrap:anywhere]">
          {source?.name ?? "原单电站不可用"} · {item.deviceType} · {item.name} · #{item.id}
        </DialogDescription>
      </DialogHeader>
      {stationId && <p className="text-muted-foreground text-sm">原单未记录类别版本与时限。</p>}
      {source && !history.data && <Pending {...history} />}
      {history.data && <CategoryVersions rows={history.data} />}
      <DialogFooter showCloseButton={!back}>
        {back && (
          <Button variant="outline" onClick={back}>
            返回类别列表
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

export function CategoryVersions({ rows }: { rows: CategoryRevision[] }) {
  if (!rows.length) return <Empty>暂无变更记录。</Empty>;
  return (
    <ol className="divide-y">
      {rows
        .slice()
        .reverse()
        .map((event) => (
          <li key={event.version} className="space-y-1.5 py-3 first:pt-0">
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <span className="font-medium text-(--series-primary)">
                V{event.version} · {events[event.action]}
              </span>
              <span>{event.role === "system" ? "系统" : roles[event.role].name}</span>
              <time dateTime={event.at} className="tabular-nums">
                {timestamp(event.at)}
              </time>
            </div>
            <div className="font-medium [overflow-wrap:anywhere]">
              {event.name} · {event.limitHours} 小时 · {categoryStatus(event)}
            </div>
            {event.reason && <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{event.reason}</p>}
          </li>
        ))}
    </ol>
  );
}

export function CategoryHistoryButton({ item, stationId }: { item: CategoryRef; stationId?: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={`查看类别 ${item.name} 的历版时限`}>
          历版时限
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] min-w-0 grid-cols-1 overflow-y-auto sm:max-w-3xl">
        <CategoryHistory item={item} stationId={stationId} />
      </DialogContent>
    </Dialog>
  );
}

export function OrderCategoryReference({ item, canReadHistory }: { item: Defect; canReadHistory: boolean }) {
  if (!item.categoryId) return null;
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs wrap-anywhere">
      <span>原单类别编号 #{item.categoryId} · 未记录报缺时的类别版本和消缺时限。</span>
      {canReadHistory && (
        <CategoryHistoryButton
          item={{
            id: item.categoryId,
            name: item.categoryName,
            deviceType: item.deviceType?.trim() ? item.deviceType : "设备类型未记录",
          }}
          stationId={item.stationId}
        />
      )}
    </div>
  );
}

export type CategoryView =
  | { mode: "create" }
  | { mode: "edit" | "toggle" | "history"; item: ManagedCategory; trigger?: HTMLButtonElement };

type Removal = { disabled: boolean; open: (item: ManagedCategory, trigger?: HTMLButtonElement) => void };

export function CategoryCommands({
  item,
  show,
  remove,
}: {
  item: ManagedCategory;
  show: (view: CategoryView) => void;
  remove?: Removal;
}) {
  return (
    <>
      <DirectoryAction
        name="历史"
        label={`类别历史 ${item.name}`}
        select={(trigger) => show({ mode: "history", item, trigger: trigger ?? undefined })}
      />
      {remove ? (
        <DirectoryAction
          name="移出目录"
          label={`将类别 ${item.name} 移出目录`}
          disabled={remove.disabled}
          select={(trigger) => remove.open(item, trigger ?? undefined)}
        />
      ) : (
        <DirectoryAction
          name={item.enabled ? "停用" : "启用"}
          label={`${item.enabled ? "停用" : "启用"}类别 ${item.name}`}
          select={(trigger) => show({ mode: "toggle", item, trigger: trigger ?? undefined })}
        />
      )}
    </>
  );
}

export function CategoryActions({
  row,
  item,
  writable,
  show,
  select,
  remove,
}: {
  row: Category;
  item?: ManagedCategory;
  writable: boolean;
  show: (view: CategoryView) => void;
  select: (category: Category) => void;
  remove?: Removal;
}) {
  return (
    <div className="flex items-center justify-end">
      <Button variant="ghost" size="sm" aria-label={`查看${row.deviceType}${row.name}记录`} onClick={() => select(row)}>
        查看记录
      </Button>
      {item && writable ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`修改类别 ${row.name}`}
            onClick={() => show({ mode: "edit", item })}
          >
            修改
          </Button>
          <DirectoryMore label={`类别 ${row.name} · ${row.id}`}>
            <CategoryCommands item={item} show={show} remove={remove} />
          </DirectoryMore>
        </>
      ) : (
        item && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`类别历史 ${row.name}`}
            data-category-history=""
            onClick={() => show({ mode: "history", item })}
          >
            历史
          </Button>
        )
      )}
    </div>
  );
}

export function resumeCategoryHistory(list: HTMLTableSectionElement, id: string, fromMenu: boolean) {
  // 同窗切回列表时原按钮已卸载，按类别编号找重新挂载的同一入口。
  const row = Array.from(list.rows).find((entry) => entry.dataset.categoryId === id);
  const selector = fromMenu ? 'button[aria-haspopup="menu"]' : "button[data-category-history]";
  resumeTaskFocus(row?.querySelector<HTMLButtonElement>(selector) ?? null);
}

export function CategoryDialog({
  types,
  categories,
  removedCategories,
  managed,
  readOnly,
  error,
  close,
  select,
  reload,
}: {
  types: { id: string; name: string }[];
  categories?: Category[];
  removedCategories?: RemovedCategory[];
  managed?: ManagedCategory[];
  readOnly: boolean;
  error?: string;
  close: () => void;
  select: (category: Category) => void;
  reload: () => void;
}) {
  const { role } = useStation();
  const [deviceType, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const [enabled, setEnabled] = useState("");
  const [view, setView] = useState<CategoryView | undefined>(undefined);
  const back = () => setView(undefined);
  const history = view?.mode === "history" ? view : undefined;
  const previousHistory = useRef(history);
  const list = useRef<HTMLTableSectionElement>(null);
  useLayoutEffect(() => {
    const previous = previousHistory.current;
    previousHistory.current = history;
    if (previous && !history && list.current) resumeCategoryHistory(list.current, previous.item.id, !!previous.trigger);
  }, [history]);
  const canWrite = !readOnly && role === "operator" && !!managed;
  const items = new Map(managed?.map((item) => [item.id, item]));
  const rows = categories?.filter(
    (item) =>
      (!deviceType || deviceType === item.deviceType) &&
      (!enabled || String(items.get(item.id)?.enabled) === enabled) &&
      item.name.toLowerCase().includes(keyword.trim().toLowerCase()),
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (history?.trigger) back();
        else close();
      }}
    >
      <DialogContent className="sm:max-w-3xl" {...(!history && { "aria-describedby": undefined })}>
        {history ? (
          <CategoryHistory item={history.item} back={back} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>缺陷类别{canWrite ? "管理" : "查询"}</DialogTitle>
              {categories && !managed && <p className="text-muted-foreground text-sm">仅显示已启用类别</p>}
            </DialogHeader>
            <div className="flex flex-wrap items-center gap-2 [&_[role=combobox]]:h-[40px] [&_input]:h-[40px] [&>button]:h-[40px]">
              <div className="min-w-0 flex-[1_1_10rem]">
                <Choice label="设备类型" options={types} value={deviceType} onChange={setType} />
              </div>
              {managed && (
                <div className="min-w-0 flex-[1_1_9rem]">
                  <Choice
                    label="启用状态"
                    options={[
                      { id: "true", name: "已启用" },
                      { id: "false", name: "已停用" },
                    ]}
                    value={enabled}
                    onChange={setEnabled}
                  />
                </div>
              )}
              <Input
                type="search"
                aria-label="搜索类别名称"
                placeholder="搜索类别名称"
                maxLength={80}
                className="flex-[2_1_11rem]"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
              {canWrite && (
                <Button disabled={!types.length} onClick={() => setView({ mode: "create" })}>
                  <Plus />
                  新增类别
                </Button>
              )}
            </div>
            {!rows && <Pending error={error} reload={reload} />}
            {rows?.length === 0 && <Empty>{categories?.length ? "没有符合条件的类别。" : "本站暂无缺陷类别。"}</Empty>}
            {rows && rows.length > 0 && (
              <div className="min-w-0 overflow-x-auto rounded-lg border">
                <table className="data-table **:is-[td,th]:px-2">
                  <thead>
                    <tr>
                      <th>设备类型</th>
                      <th>缺陷类别</th>
                      <th className="text-right">消缺时限</th>
                      {managed && <th>状态</th>}
                      <th className="text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody ref={list}>
                    {rows.map((category) => {
                      const item = items.get(category.id);
                      return (
                        <tr key={category.id} data-category-id={category.id}>
                          <td className="wrap-anywhere whitespace-normal">{category.deviceType}</td>
                          <td className="max-w-48 min-w-28 [overflow-wrap:anywhere] whitespace-normal">
                            {category.name}
                          </td>
                          <td className="text-right">{category.limitHours} 小时</td>
                          {item && (
                            <td>
                              <span className={item.enabled ? "text-(--series-secondary)" : "text-muted-foreground"}>
                                {item.enabled ? "已启用" : "已停用"}
                              </span>
                              <span className="text-muted-foreground ml-1 text-xs">V{item.version}</span>
                            </td>
                          )}
                          <td className="text-right">
                            <CategoryActions
                              row={category}
                              item={item}
                              writable={canWrite}
                              show={setView}
                              select={select}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <DialogFooter showCloseButton />
          </>
        )}
      </DialogContent>
      {view && view.mode !== "history" && canWrite && (
        <CategoryEditor
          trigger={view.mode === "toggle" ? view.trigger : undefined}
          item={view.mode === "create" ? undefined : view.item}
          toggle={view.mode === "toggle"}
          types={types}
          categories={managed}
          removedCategories={removedCategories}
          close={back}
          reload={() => {
            back();
            reload();
          }}
        />
      )}
    </Dialog>
  );
}
