import { useState } from "react";

import { History, ListFilter, PencilLine, Plus, Search } from "lucide-react";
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

import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { Choice } from "./choice";
import type { HistoryLink } from "./history";

type Entry = { id: string; name: string; enabled: boolean; version: number };
type Category = Entry & { itemCount: number };
type Item = Entry & { categoryId: string; category: string; categoryEnabled: boolean; available: boolean };
type Edit = { kind: "categories"; entry?: Category } | { kind: "items"; entry?: Item; toggle?: boolean };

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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {action}
            {label}
          </DialogTitle>
          <DialogDescription>变更仅影响新填报的月份，已保存的记录保留原检查项。</DialogDescription>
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
              {group?.name} · {name}
            </p>
          ) : (
            <>
              {edit.kind === "items" && (
                <div className="space-y-2">
                  <p className="font-medium">检查类别</p>
                  <Choice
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
              <div className="flex items-center justify-between">
                <p className="font-medium">{label}状态</p>
                <Choice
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
          {edit.kind === "categories" && !enabled && (
            <p className="text-muted-foreground text-xs">
              停用后，该类别下的全部项目将从新模板移除，项目自身的开关保持不变。
            </p>
          )}
          {edit.kind === "items" && enabled && !group?.enabled && (
            <p className="text-muted-foreground text-xs">所属类别已停用。请先启用类别，项目才会出现在新模板中。</p>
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

export function Catalog({ onHistory }: { onHistory: (link: HistoryLink) => void }) {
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
  const groups = useResource<Category[]>(role, stationPath(station.id, "checklists/categories"));
  const list = useResource<Item[]>(role, stationPath(station.id, `checklists/items?${filters.toString()}`));
  const categories = groups.data;
  const items = list.data;

  function refresh() {
    setEdit(undefined);
    groups.reload();
    list.reload();
  }

  function reset() {
    setKeyword("");
    setQuery("");
    setSelected("");
    setEnabled("all");
  }

  if (!categories) return <Pending {...groups} />;
  const initial = categories.find((category) => category.enabled) ?? categories[0];

  return (
    <div className="grid items-start gap-4 @3xl:grid-cols-[15rem_minmax(0,1fr)]">
      <section className="panel">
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
              新增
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
                <span className="text-muted-foreground text-xs tabular-nums">
                  {!group.enabled && "停用 · "}
                  {group.itemCount}
                </span>
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                title="查看该类别的历史填报"
                aria-label={`查看类别 ${group.name} 的历史填报`}
                onClick={() => onHistory({ field: "categoryId", id: group.id, name: group.name })}
              >
                <History />
              </Button>
              {writable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`编辑类别 ${group.name}`}
                  title="编辑类别及启停"
                  onClick={() => setEdit({ kind: "categories", entry: group })}
                >
                  <PencilLine />
                </Button>
              )}
            </div>
          ))}
          {!categories.length && <Empty>暂无检查类别</Empty>}
        </div>
      </section>

      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
          <div className="space-y-1">
            <h2 className="panel-title">其他检查项</h2>
            <p className="text-muted-foreground text-xs">类别与项目都启用时，检查项才会进入新模板。</p>
          </div>
          {writable && (
            <Button disabled={!categories.length} onClick={() => setEdit({ kind: "items" })}>
              <Plus />
              新增检查项
            </Button>
          )}
        </div>
        <form
          className="flex flex-wrap items-center gap-2 px-4 pb-4 @xl:px-5"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(keyword.trim());
          }}
        >
          <Input
            type="search"
            className="min-w-32 flex-1 basis-48"
            placeholder="输入项目或类别名称"
            aria-label="检查项关键词"
            maxLength={120}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              if (!event.target.value) setQuery("");
            }}
          />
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
          <Button type="submit" variant="outline">
            <Search />
            查询
          </Button>
          <Button type="button" variant="ghost" onClick={reset}>
            重置
          </Button>
        </form>
        {!items && <Pending {...list} />}
        {items &&
          (items.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>检查项目</th>
                    <th>状态</th>
                    <th className="hidden @4xl:table-cell">版本</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="min-w-36 [overflow-wrap:anywhere] whitespace-normal">
                        <div className="text-muted-foreground mb-1 text-xs">{item.category}</div>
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
                        {writable && (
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
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={(item.enabled ? "停用 " : "启用 ") + item.name}
                              onClick={() => setEdit({ kind: "items", entry: item, toggle: true })}
                            >
                              {item.enabled ? "停用" : "启用"}
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>
              没有符合条件的检查项。
              {(query || selected || enabled !== "all") && (
                <Button size="sm" variant="outline" onClick={reset}>
                  清除筛选
                </Button>
              )}
            </Empty>
          ))}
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
