import { useState } from "react";

import { FolderMinus, History, Pencil, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { Device } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { ListTools, useTableRows } from "../organization/list-tools";
import { CategoryHistory, type CategoryView } from "./category-dialog";
import { CategoryEditor } from "./category-editor";
import { CategoryRemoval } from "./category-removal";
import {
  type Category,
  type CategoryRemovalResult,
  type ManagedCategory,
  matchesCategoryRemoval,
  type RemovedCategory,
} from "./defects";
import { RemovedCategories } from "./removed-categories";
import { managedCatalog, useDefectReport } from "./use-defect-report";

// 导航项不创建类别。新增时只允许选择本站设备清单中的实际类型。
const deviceGroups = [
  "线路",
  "主变",
  "SVG",
  "二次设备",
  "箱变",
  "逆变器",
  "直流汇流箱",
  "组件",
  "接地/站用变",
  "风机",
  "高压开关柜",
  "互感器",
  "断路器/隔离开关",
  "避雷器",
  "隔离开关",
  "GIS",
  "交流汇流箱",
  "变流器",
  "变压器",
  "箱逆变一体机",
  "储能系统",
  "低压配电",
  "环境监测仪",
  "电抗器/电容器",
  "光伏跟踪系统",
  "杆塔",
];

type SelectCategory = (category: Category) => void;

export function CategoryWork({ select }: { select: SelectCategory }) {
  const { station, role, actorId } = useStation();
  const [deviceType, choose] = useState(deviceGroups[0]);
  const [keyword, setKeyword] = useState("");
  const [directory, setDirectory] = useState("current");
  const [removedKeyword, setRemovedKeyword] = useState("");
  const [removal, setRemoval] = useState<CategoryRemovalResult>();
  const report = useDefectReport(role, station.id, "");
  const devices = useResource<(Device & { stationId?: string })[]>(role, stationPath(station.id, "devices"), actorId);
  function reload() {
    devices.reload();
    report.reload();
  }
  const mismatch = devices.data?.some((d) => d.stationId !== undefined && d.stationId !== station.id);
  if (!report.data || !devices.data || mismatch) {
    return (
      <Pending
        reload={reload}
        error={mismatch ? "设备清单与所选电站不符，请重新加载。" : (report.error ?? devices.error)}
      />
    );
  }
  const removed = report.data.removedCategories ?? [];
  const record = removal && removed.find((row) => row.id === removal.request.id);
  const verified =
    removal &&
    report.data.snapshot &&
    report.data.stationId === removal.request.stationId &&
    matchesCategoryRemoval(removal.request, record) &&
    record.at === removal.at;
  const current = (
    <>
      {removal &&
        (verified && record ? (
          <div role="status" className="mb-3 flex flex-wrap items-center gap-2 text-sm wrap-anywhere">
            {record.name}（{record.id}）已移出目录 · V{record.version}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setRemovedKeyword(record.id);
                setDirectory("removed");
                setRemoval(undefined);
              }}
            >
              按原编号回看
            </Button>
          </div>
        ) : (
          <p role="alert" className="text-destructive mb-3 text-sm wrap-anywhere">
            本站目录与类别 {removal.request.id} 的移出回执尚未核对一致。请刷新目录并按原编号核查，勿重复提交。
          </p>
        ))}
      <CategoryList
        deviceType={deviceType}
        choose={choose}
        keyword={keyword}
        setKeyword={setKeyword}
        types={[...new Set(devices.data.map((d) => d.type))]}
        categories={report.data.categories}
        removedCategories={report.data.removedCategories}
        readOnly={role !== "operator" || !report.data.snapshot || (!!removal && !verified)}
        select={select}
        reload={(result) => {
          if (result) setRemoval(result);
          reload();
        }}
      />
    </>
  );
  if (!report.data.snapshot) return current;
  return (
    <Tabs value={directory} onValueChange={setDirectory} className="min-w-0">
      <TabsList aria-label="缺陷类别目录">
        <TabsTrigger value="current">现行目录</TabsTrigger>
        <TabsTrigger value="removed">已移出（{removed.length}）</TabsTrigger>
      </TabsList>
      <TabsContent value="current" className="min-w-0">
        {current}
      </TabsContent>
      <TabsContent value="removed" className="min-w-0">
        <RemovedCategories
          records={removed}
          keyword={removedKeyword}
          setKeyword={setRemovedKeyword}
          select={select}
          reload={reload}
        />
      </TabsContent>
    </Tabs>
  );
}

export function categoryTargets(visible: Category[], checked: ReadonlySet<string>, managed?: ManagedCategory[]) {
  const items = new Map(managed?.map((item) => [item.id, item]));
  const selected = visible.filter((item) => checked.has(item.id));
  const single = checked.size === 1 && selected.length === 1 ? items.get(selected[0].id) : undefined;
  return { items, selected, single };
}

export function CategoryList({
  deviceType,
  choose,
  keyword,
  setKeyword,
  types,
  categories,
  removedCategories,
  readOnly,
  select,
  reload,
}: {
  deviceType: string;
  choose: (name: string) => void;
  keyword: string;
  setKeyword: (text: string) => void;
  types: string[];
  categories: Category[];
  removedCategories?: RemovedCategory[];
  readOnly: boolean;
  select: SelectCategory;
  reload: (result?: CategoryRemovalResult) => void;
}) {
  const [checked, setChecked] = useState(new Set<string>());
  const [view, setView] = useState<CategoryView | { mode: "remove"; item: ManagedCategory } | undefined>(undefined);
  const managed = managedCatalog(categories) ? categories : undefined;
  const writable = !readOnly && !!managed;
  const counts = new Map<string, number>();
  for (const { deviceType: type } of categories) counts.set(type, (counts.get(type) ?? 0) + 1);
  const groups = new Set([...deviceGroups, ...types, ...counts.keys()]);
  groups.delete("其他");
  const rows = categories.filter(
    (row) => row.deviceType === deviceType && row.name.toLowerCase().includes(keyword.trim().toLowerCase()),
  );
  const { visible, pager, first } = useTableRows(rows, {});
  const { items, selected, single } = categoryTargets(visible, checked, managed);
  function removeAction(item: ManagedCategory | undefined, source: "toolbar" | "row") {
    const toolbar = source === "toolbar";
    const target = writable && !view ? item : undefined;
    return (
      <Button
        type="button"
        size="sm"
        variant={toolbar ? "outline" : "ghost"}
        disabled={!target}
        aria-label={toolbar ? "将所选类别移出目录" : `将类别 ${item?.name} 移出目录`}
        title={toolbar ? "勾选本页一个类别后移出目录" : undefined}
        onClick={() => target && setView({ mode: "remove", item: target })}
      >
        {toolbar && <FolderMinus />}
        移出目录
      </Button>
    );
  }
  function toggle(rows: Category[], value: boolean) {
    const next = new Set(checked);
    for (const item of rows) {
      if (value) next.add(item.id);
      else next.delete(item.id);
    }
    setChecked(next);
  }
  function filter(text: string) {
    setKeyword(text);
    setChecked(new Set());
    first();
  }
  const close = () => setView(undefined);
  return (
    <div className="grid min-w-0 gap-4 @3xl:grid-cols-[12rem_minmax(0,1fr)]">
      <section className="panel min-w-0 self-start">
        <h2 className="panel-title border-b p-4">设备类型</h2>
        <div className="max-h-44 overflow-y-auto p-2 @3xl:max-h-[65dvh]">
          {[...groups, "其他"].map((type) => (
            <button
              type="button"
              key={type}
              aria-pressed={deviceType === type}
              className="hover:bg-muted flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm wrap-anywhere focus-visible:-outline-offset-2 aria-pressed:bg-(--series-primary)/10 aria-pressed:font-medium aria-pressed:text-(--series-primary)"
              onClick={() => {
                choose(type);
                filter("");
              }}
            >
              {type}
              <span className="text-xs tabular-nums">{counts.get(type) ?? 0}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="panel min-w-0 [&_button[data-size=icon-sm][aria-label]]:rounded-full">
        <ListTools
          label="缺陷类别"
          filtering={!!keyword}
          reset={() => filter("")}
          refresh={() => reload()}
          onSearch={first}
          summary={
            <>
              {deviceType} · {rows.length} 条{!writable && " · 只读"}
            </>
          }
          actions={
            writable && (
              <>
                <Button size="sm" disabled={!types.length} onClick={() => setView({ mode: "create" })}>
                  <Plus />
                  新增
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!single}
                  title="勾选本页一个类别后修改"
                  onClick={() => single && setView({ mode: "edit", item: single })}
                >
                  <Pencil />
                  修改
                </Button>
                {removeAction(single, "toolbar")}
              </>
            )
          }
        >
          <label htmlFor="defect-category-search" className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            类别名称
            <Input
              id="defect-category-search"
              type="search"
              className="w-48 max-w-full"
              maxLength={80}
              placeholder="请输入类别名称"
              value={keyword}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
        </ListTools>
        {checked.size > 0 && (
          <div className="flex items-center gap-2 px-4 pb-2 text-sm">
            <span role="status">已选 {checked.size} 条</span>
            <Button variant="ghost" size="sm" onClick={() => setChecked(new Set())}>
              清空勾选
            </Button>
          </div>
        )}
        <div className="overflow-x-auto">
          <table aria-label="缺陷故障类别" className="data-table [&_td]:px-2 [&_th]:px-2">
            <thead>
              <tr>
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="全选本页"
                    disabled={!visible.length}
                    ref={(node) => {
                      if (node) node.indeterminate = selected.length > 0 && selected.length < visible.length;
                    }}
                    checked={visible.length > 0 && selected.length === visible.length}
                    onChange={(event) => toggle(visible, event.target.checked)}
                  />
                </th>
                <th>类别名称</th>
                <th>消缺时限（h）</th>
                <th>状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const item = items.get(row.id);
                return (
                  <tr key={row.id} className={checked.has(row.id) ? "bg-(--series-primary)/8" : undefined}>
                    <td className="text-center">
                      <input
                        type="checkbox"
                        aria-label={`选择类别 ${row.name}`}
                        checked={checked.has(row.id)}
                        onChange={(event) => toggle([row], event.target.checked)}
                      />
                    </td>
                    <td className="min-w-28 wrap-anywhere whitespace-normal">{row.name}</td>
                    <td>{row.limitHours}</td>
                    <td>
                      {item ? (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.enabled}
                          aria-label={`${row.name} 启用状态`}
                          title={`${item.enabled ? "已启用" : "已停用"} · V${item.version}`}
                          disabled={!writable}
                          className="bg-muted-foreground inline-flex h-5 w-9 items-center rounded-full p-0.5 align-middle disabled:opacity-65 aria-checked:justify-end aria-checked:bg-(--series-primary)"
                          onClick={() => setView({ mode: "toggle", item })}
                        >
                          <span className="size-4 rounded-full bg-white" />
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="text-right">
                      {writable && item && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title="修改"
                          aria-label={`修改类别 ${row.name}`}
                          onClick={() => setView({ mode: "edit", item })}
                        >
                          <Pencil />
                        </Button>
                      )}
                      {item && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title="历史"
                          aria-label={`类别历史 ${row.name}`}
                          onClick={() => setView({ mode: "history", item })}
                        >
                          <History />
                        </Button>
                      )}
                      <Button variant="ghost" size="sm" className="text-(--series-primary)" onClick={() => select(row)}>
                        查看记录
                      </Button>
                      {writable && item && removeAction(item, "row")}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={5} className="text-muted-foreground text-center">
                    暂无数据
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {pager}
        {writable && !types.includes(deviceType) && (
          <p className="text-muted-foreground px-4 py-2 text-xs">
            本站暂无此类设备，新增类别仅可选择本站已有设备类型。
          </p>
        )}
      </section>
      {view?.mode === "remove" && writable && (
        <CategoryRemoval
          item={view.item}
          close={close}
          reload={(result) => {
            close();
            setChecked(new Set());
            reload(result);
          }}
        />
      )}
      {view?.mode === "history" ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent className="max-h-[90dvh] min-w-0 grid-cols-1 overflow-y-auto sm:max-w-3xl">
            <CategoryHistory item={view.item} back={close} />
          </DialogContent>
        </Dialog>
      ) : (
        view &&
        view.mode !== "remove" &&
        writable && (
          <CategoryEditor
            initialType={types.includes(deviceType) ? deviceType : undefined}
            item={view.mode === "create" ? undefined : view.item}
            toggle={view.mode === "toggle"}
            types={types.map((name) => ({ id: name, name }))}
            categories={managed}
            removedCategories={removedCategories}
            close={close}
            reload={(saved) => {
              close();
              if (saved) choose(saved.deviceType);
              setKeyword("");
              reload();
            }}
          />
        )
      )}
    </div>
  );
}
