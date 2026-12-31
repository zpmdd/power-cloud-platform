import { useState } from "react";

import { Ban, ListFilter, PencilLine, Plus } from "lucide-react";
import { toast } from "sonner";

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
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { RowCommand, RowMore } from "../safety/_components/row-more";
import { Choice } from "./choice";
import { type FilterPanel, FilterTools, useFilterPanel } from "./filter-tools";
import type { HistoryLink } from "./history";

type Entry = { id: string; name: string; enabled: boolean; version: number };
type Category = Entry & { itemCount: number };
type Item = Entry & { categoryId: string; category: string; categoryEnabled: boolean; available: boolean };
type Edit =
  | { kind: "categories"; entry?: Category }
  | { kind: "items"; entry?: Item; toggle?: boolean; trigger?: HTMLButtonElement };

function EntryDialog({
  edit,
  categories,
  selected,
  close,
  refresh,
}: {
  edit: Edit;
  categories: Category[];
  selected: string;
  close: () => void;
  refresh: () => void;
}) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const { entry } = edit;
  const toggle = edit.kind === "items" && edit.toggle;
  const trigger = edit.kind === "items" ? edit.trigger : undefined;
  const label = edit.kind === "categories" ? "检查类别" : "检查项目";
  const [name, setName] = useState(entry?.name ?? "");
  const [enabled, setEnabled] = useState(toggle ? !entry?.enabled : (entry?.enabled ?? true));
  const [categoryId, setCategoryId] = useState(edit.kind === "items" && edit.entry ? edit.entry.categoryId : selected);
  const group = categories.find((category) => category.id === categoryId);
  const blocked = busy || !!failure?.conflict;
  const valid = name.trim() && (edit.kind === "categories" || !!group);
  let action = entry ? "编辑" : "新增";
  if (toggle) action = enabled ? "启用" : "停用";

  const submitLabel = toggle ? `确认${action}` : "保存";

  function save() {
    if (!valid || blocked || role !== "operator") return;
    const path = `checklists/${edit.kind}${entry ? `/${entry.id}` : ""}`;
    const body = {
      name: name.trim(),
      enabled,
      ...(edit.kind === "items" ? { categoryId } : {}),
      ...(entry ? { version: entry.version } : {}),
    };
    void execute(
      (signal) =>
        jsonRequest<Entry>(role, stationPath(station.id, path), signal, {
          method: entry ? "PUT" : "POST",
          body,
        }),
      () => {
        toast.success(`${label}已${action}`);
        refresh();
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        showCloseButton={!busy}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
      >
        <DialogHeader>
          <DialogTitle>
            {action}
            {label}
          </DialogTitle>
          <DialogDescription>仅影响新模板，已有草稿和已提交的月检不变。</DialogDescription>
        </DialogHeader>
        <form
          id="checklist-entry"
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          {toggle ? (
            <p className="bg-muted rounded-lg p-3 [overflow-wrap:anywhere]">
              {group?.name} · {name} · V{entry?.version}
            </p>
          ) : (
            <>
              {edit.kind === "items" && (
                <div className="space-y-2">
                  <p className="font-medium">检查类别</p>
                  <Choice
                    fullWidth
                    label="检查类别"
                    value={categoryId}
                    onChange={setCategoryId}
                    disabled={blocked}
                    options={categories.map((category) => [
                      category.id,
                      `「${category.name}」${category.enabled ? "" : "（已停用）"}`,
                      undefined,
                      category.name,
                    ])}
                  />
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="checklist-name">{label}名称</Label>
                <Input
                  id="checklist-name"
                  required
                  value={name}
                  maxLength={edit.kind === "categories" ? 40 : 120}
                  onChange={(event) => setName(event.target.value)}
                  disabled={blocked}
                />
              </div>
              <div className="space-y-2">
                <p className="font-medium">{label}状态</p>
                <Choice
                  fullWidth
                  label={`${label}状态`}
                  value={enabled ? "true" : "false"}
                  onChange={(value) => setEnabled(value === "true")}
                  options={[
                    ["true", "启用"],
                    ["false", "停用"],
                  ]}
                  disabled={blocked}
                />
              </div>
            </>
          )}
          {!enabled && (
            <p role="status">
              {edit.kind === "categories"
                ? "该类别下全部项目将退出新模板，项目自身的开关不变。"
                : "停用后，新模板不再包含此项目。"}
            </p>
          )}
          {edit.kind === "items" && enabled && group && !group.enabled && (
            <p role="status">所属类别已停用，启用类别后此项目才会进入新模板。</p>
          )}
          <Failure failure={failure} onRefresh={refresh} />
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" form="checklist-entry" disabled={!valid || blocked}>
            {busy ? "保存中…" : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Catalog({ scope, onHistory }: { scope: string; onHistory: (link: HistoryLink) => void }) {
  const { station, role } = useStation();
  const writable = role === "operator";
  const [edit, setEdit] = useState<Edit>();
  const [selected, setSelected] = useState("");
  const [enabled, setEnabled] = useState("all");
  const [keyword, setKeyword] = useState("");
  const [query, setQuery] = useState("");
  const filters = new URLSearchParams();
  if (query) filters.set("q", query);
  if (selected) filters.set("categoryId", selected);
  if (enabled !== "all") filters.set("enabled", enabled);
  const panel = useFilterPanel("检查项目", filters.size > 0, keyword.trim() !== query);
  const groups = useResource<Category[]>(role, stationPath(station.id, "checklists/categories"), scope);
  const list = useResource<Item[]>(role, stationPath(station.id, `checklists/items?${filters.toString()}`), scope);
  const categories = groups.data;
  const items = list.data;

  function refresh() {
    setEdit(undefined);
    groups.reload();
    list.reload();
  }

  function reset() {
    if (!filters.size) list.reload();
    setKeyword("");
    setQuery("");
    setSelected("");
    setEnabled("all");
  }

  if (!categories) return <Pending {...groups} />;
  const initial = categories.find((category) => category.enabled) ?? categories[0];

  return (
    <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(16rem,26%)_minmax(0,1fr)]">
      <section className="panel order-last @4xl:order-first">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="panel-title">检查类别</h2>
          {writable && (
            <Button
              size="sm"
              variant="outline"
              aria-label="新增检查类别"
              onClick={() => setEdit({ kind: "categories" })}
            >
              <Plus />
              新增类别
            </Button>
          )}
        </div>
        <div className="grid gap-1 p-2">
          <Button
            className="justify-start"
            variant={selected ? "ghost" : "secondary"}
            aria-pressed={!selected}
            onClick={() => setSelected("")}
          >
            <ListFilter />
            全部类别
          </Button>
          {categories.map((group) => (
            <div key={group.id} className="flex items-center gap-1">
              <Button
                variant={selected === group.id ? "secondary" : "ghost"}
                aria-pressed={selected === group.id}
                className="h-auto min-h-9 min-w-0 flex-1 justify-between py-2 text-left"
                onClick={() => setSelected(group.id)}
              >
                <span className="[overflow-wrap:anywhere] whitespace-normal">{group.name}</span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {!group.enabled && "停用 · "}
                  {group.itemCount}
                </span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                title="查看该类别的历史填报"
                aria-label={`查看类别 ${group.name} 的历史填报`}
                onClick={() => onHistory({ field: "categoryId", id: group.id, name: group.name })}
              >
                历史
              </Button>
              {writable && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`编辑类别 ${group.name}`}
                  title="编辑类别及启停"
                  onClick={() => setEdit({ kind: "categories", entry: group })}
                >
                  编辑
                </Button>
              )}
            </div>
          ))}
          {!categories.length && <Empty>暂无检查类别</Empty>}
        </div>
      </section>

      <section className="panel overflow-hidden" data-filter-scope="">
        <form
          id={panel.controls}
          hidden={!panel.open}
          data-filters=""
          className="border-b px-4 py-3.5 @xl:px-5"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(keyword.trim());
          }}
        >
          <div data-field="" className="@min-[510px]:@max-[740px]:col-span-2 @min-[980px]:col-span-2">
            <Label htmlFor="checklist-search">关键字</Label>
            <Input
              type="search"
              className="min-w-32 flex-1 basis-48"
              id="checklist-search"
              placeholder="项目或类别名称"
              aria-describedby={panel.open && panel.pending ? "checklist-search-hint" : undefined}
              maxLength={120}
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value);
                if (!event.target.value) setQuery("");
              }}
            />
          </div>
          <div data-field="">
            可用状态
            <Choice
              label="可用状态"
              value={enabled}
              onChange={setEnabled}
              options={[
                ["all", "全部状态"],
                ["true", "已启用"],
                ["false", "已停用"],
              ]}
            />
          </div>
          <div data-actions="">
            <Button type="submit" size="sm">
              搜索
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={reset}>
              重置
            </Button>
          </div>
        </form>
        {items ? (
          <ItemList
            panel={panel}
            query={query}
            items={items}
            hasCategory={!!categories.length}
            editing={!!edit}
            onHistory={onHistory}
            setEdit={writable ? setEdit : undefined}
            refresh={refresh}
          />
        ) : (
          <>
            <div className="flex px-4 py-3">
              <FilterTools panel={panel} />
            </div>
            <Pending {...list} />
          </>
        )}
      </section>
      {edit && (
        <EntryDialog
          edit={edit}
          categories={categories}
          selected={selected || initial?.id || ""}
          close={() => setEdit(undefined)}
          refresh={refresh}
        />
      )}
    </div>
  );
}

export function ItemStatusButton(
  props: ({ row: Item } | { selected: Item | undefined }) & { setEdit: (edit: Edit) => void },
) {
  const inline = "row" in props;
  const item = inline ? props.row : props.selected;
  const target = inline || (item?.enabled && item.available) ? item : undefined;
  const action = inline && !props.row.enabled ? "启用" : "停用";
  return (
    <RowCommand
      type="button"
      variant={inline ? "ghost" : "outline"}
      size="sm"
      aria-haspopup="dialog"
      aria-label={inline ? `${action} ${props.row.name}` : "停用所选检查项目"}
      title={
        target ? `${action} ${target.category} · ${target.name} · V${target.version}` : "请选择一个已启用的检查项目"
      }
      disabled={!target}
      choose={target && ((trigger) => props.setEdit({ kind: "items", entry: target, toggle: true, trigger }))}
    >
      {!inline && <Ban />}
      {action}
    </RowCommand>
  );
}

export function ItemList({
  items,
  hasCategory,
  editing = false,
  onHistory,
  setEdit,
  refresh,
  panel,
  query = "",
}: {
  items: Item[];
  hasCategory: boolean;
  editing?: boolean;
  onHistory: (link: HistoryLink) => void;
  setEdit?: (edit: Edit) => void;
  refresh: () => void;
  panel?: FilterPanel;
  query?: string;
}) {
  const [picked, setPicked] = useState<Item>();
  const active = picked && items.includes(picked) ? picked : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 @xl:px-5">
        {setEdit && (
          <>
            <Button
              size="sm"
              aria-label="新增检查项目"
              disabled={!hasCategory}
              onClick={() => setEdit({ kind: "items" })}
            >
              <Plus /> 新增
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!active}
              onClick={() => active && setEdit({ kind: "items", entry: active })}
            >
              <PencilLine /> 修改
            </Button>
            <ItemStatusButton selected={hasCategory && !editing ? active : undefined} setEdit={setEdit} />
            {active && (
              <Button type="button" size="sm" variant="ghost" disabled={editing} onClick={() => setPicked(undefined)}>
                清除勾选
              </Button>
            )}
          </>
        )}
        {panel?.open && panel.pending && (
          <p id="checklist-search-hint" role="status" className="text-sm wrap-anywhere">
            关键字已更改，尚未搜索。
            {query ? (
              <>
                当前结果仍按「<bdi className="font-medium whitespace-pre-wrap">{query}</bdi>」筛选。
              </>
            ) : (
              "当前结果未按关键字筛选。"
            )}
          </p>
        )}
        <FilterTools panel={panel} refreshLabel="刷新检查项目和类别" refresh={refresh} />
      </div>
      <div className="overflow-x-auto">
        <table data-ledger="" className="data-table" aria-label="其他检查项目">
          <thead>
            <tr>
              <th>序号</th>
              <th>检查类别</th>
              <th>检查项目</th>
              <th>状态</th>
              <th className="hidden @4xl:table-cell">版本</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {!items.length && (
              <tr>
                <td colSpan={6}>
                  <Empty>暂无数据</Empty>
                </td>
              </tr>
            )}
            {items.map((item, index) => (
              <tr key={item.id} className={active === item ? "bg-muted/50" : undefined}>
                <td>
                  {setEdit ? (
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="radio"
                        name="checklist-item"
                        aria-label={`选择 ${item.category} · ${item.name}`}
                        className="size-4 accent-(--series-primary)"
                        checked={active === item}
                        onChange={() => setPicked(item)}
                      />
                      {index + 1}
                    </label>
                  ) : (
                    index + 1
                  )}
                </td>
                <td className="min-w-24 [overflow-wrap:anywhere] whitespace-normal">{item.category}</td>
                <td className="min-w-36 [overflow-wrap:anywhere] whitespace-normal">
                  <span className="font-medium">{item.name}</span>
                </td>
                <td className={item.available ? "text-(--series-secondary)" : "text-muted-foreground"}>
                  {item.available && "已启用"}
                  {!item.enabled && "已停用"}
                  {item.enabled && !item.categoryEnabled && "类别已停用"}
                </td>
                <td className="text-muted-foreground hidden @4xl:table-cell">V{item.version}</td>
                <td className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`查看项目 ${item.category} · ${item.name} 的历史填报`}
                    onClick={() => onHistory({ field: "itemId", id: item.id, name: item.name })}
                  >
                    历史
                  </Button>
                  {setEdit && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-(--series-primary)"
                        aria-label={`编辑 ${item.name}`}
                        onClick={() => setEdit({ kind: "items", entry: item })}
                      >
                        编辑
                      </Button>
                      <RowMore label={`${item.category} · ${item.name}`}>
                        <ItemStatusButton row={item} setEdit={setEdit} />
                      </RowMore>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
