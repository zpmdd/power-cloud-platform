import { useState } from "react";

import { ArrowLeft, History, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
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
      {back && (
        <Button className="w-fit" variant="outline" size="sm" onClick={back}>
          <ArrowLeft />
          返回类别列表
        </Button>
      )}
      {stationId && (
        <p className="text-muted-foreground text-xs">下列时限属于各版类别，原单未记录报缺时的类别版本和消缺时限。</p>
      )}
      {source && !history.data && <Pending {...history} />}
      {history.data && <CategoryVersions rows={history.data} />}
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
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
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
        <Button type="button" variant="outline" size="sm" aria-label={`查看类别 ${item.name} 的历版时限`}>
          <History />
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

export type CategoryView = { mode: "create" } | { mode: "edit" | "toggle" | "history"; item: ManagedCategory };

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
  const { role, station } = useStation();
  const [deviceType, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const [enabled, setEnabled] = useState("");
  const [view, setView] = useState<CategoryView | undefined>(undefined);
  const back = () => setView(undefined);
  const canWrite = !readOnly && role === "operator" && !!managed;
  const items = new Map(managed?.map((item) => [item.id, item]));
  const rows = categories?.filter(
    (item) =>
      (!deviceType || deviceType === item.deviceType) &&
      (!enabled || String(items.get(item.id)?.enabled) === enabled) &&
      item.name.toLowerCase().includes(keyword.trim().toLowerCase()),
  );

  if (view && view.mode !== "history" && canWrite) {
    return (
      <CategoryEditor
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
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] min-w-0 grid-cols-1 overflow-y-auto sm:max-w-3xl">
        {view?.mode === "history" ? (
          <CategoryHistory item={view.item} back={back} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>缺陷类别{canWrite ? "管理" : "查询"}</DialogTitle>
              <DialogDescription>
                {station.name} · 仅供虚构演示。
                {categories && (managed ? "仅列现行类别，停用类别保留历史工单。" : "当前仅可查询启用类别。")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-36">
                <Choice label="设备类型" options={types} value={deviceType} onChange={setType} />
              </div>
              {managed && (
                <div className="w-32">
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
                className="flex-[1_1_10rem]"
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
                      <th>消缺时限</th>
                      {managed && <th>状态</th>}
                      <th className="text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((category) => {
                      const item = items.get(category.id);
                      return (
                        <tr key={category.id}>
                          <td>{category.deviceType}</td>
                          <td className="max-w-48 min-w-28 [overflow-wrap:anywhere] whitespace-normal">
                            {category.name}
                          </td>
                          <td>{category.limitHours} 小时</td>
                          {item && (
                            <td>
                              <span className={item.enabled ? "text-(--series-secondary)" : "text-muted-foreground"}>
                                {item.enabled ? "已启用" : "已停用"}
                              </span>
                              <span className="text-muted-foreground ml-1 text-xs">V{item.version}</span>
                            </td>
                          )}
                          <td className="text-right">
                            {canWrite && item && (
                              <>
                                <Button variant="ghost" size="sm" onClick={() => setView({ mode: "edit", item })}>
                                  修改
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => setView({ mode: "toggle", item })}>
                                  {item.enabled ? "停用" : "启用"}
                                </Button>
                              </>
                            )}
                            {item && (
                              <Button variant="ghost" size="sm" onClick={() => setView({ mode: "history", item })}>
                                <History />
                                历史
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`查看${category.deviceType}${category.name}记录`}
                              className="text-(--series-primary)"
                              onClick={() => select(category)}
                            >
                              查看记录
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
