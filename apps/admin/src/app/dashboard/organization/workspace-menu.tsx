import { useState } from "react";

import { Folder, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Empty } from "../_components/state";
import { businessEntries } from "../_components/workspace/business";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { Branch, Filter, SearchBox, State } from "./filters";
import { ListTools } from "./list-tools";
import type { LayoutNode } from "./menu-navigation";
import { toggle } from "./organization";

type Item = {
  id: string;
  name: string;
  children: Item[];
  icon?: LucideIcon;
  component?: string;
  enabled?: boolean;
  action?: string;
};

// 工作台目录按业务入口分层。本站两层菜单方案有独立的排序与保存规则。
export function WorkspaceMenu({ nodes, refresh }: { nodes: LayoutNode[]; refresh?: () => void }) {
  const available = useMenuApplication()?.available ?? [];
  const [expanded, setExpanded] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("all");
  const [descending, setDescending] = useState(false);
  const query = name.trim().toLowerCase();
  const filtering = Boolean(query) || status !== "all";
  const system: Item = { id: "system", name: "系统功能管理", children: [] };
  const production: Item = { id: "production", name: "生产管理", children: [] };
  for (const entry of businessEntries) {
    if (entry.key === "home") continue;
    const component = `${entry.section}/${entry.key}`;
    const page = available.find((item) => item.id === entry.section || item.id === component);
    if (!page) continue;
    const root = entry.group === "系统管理" ? system : production;
    let parent = root;
    if (entry.group) {
      const group = root.children.find((item) => item.id === entry.group);
      parent = group ?? { id: entry.group, name: entry.group, children: [] };
      if (!group) root.children.push(parent);
    }
    const node = nodes.find((item) => item.component === component || item.component === entry.key);
    parent.children.push({
      id: entry.key,
      name: entry.title,
      icon: page.icon,
      component: node?.component ?? entry.section,
      enabled: node?.enabled,
      children: Object.entries(node?.actions ?? {}).map(([action, label]) => ({
        id: `${entry.key}/${action}`,
        name: label,
        action,
        children: [],
      })),
    });
  }

  const branches: string[] = [];
  type Row = { item: Item; depth: number; order: number };
  function visible(items: Item[], depth = 0, parentMatches = false): Row[] {
    const ordered = items.map((item, index) => ({ item, depth, order: index + 1 }));
    if (descending) ordered.reverse();
    return ordered.flatMap((row) => {
      const { item } = row;
      if (item.children.length) branches.push(item.id);
      const matches = parentMatches || item.name.toLowerCase().includes(query);
      const inState = status === "all" || item.enabled === (status === "enabled");
      const children = visible(item.children, depth + 1, matches);
      if (filtering) return (matches && inState) || children.length ? [row, ...children] : [];
      return expanded.includes(item.id) ? [row, ...children] : [row];
    });
  }
  const rows = visible([system, production].filter((root) => root.children.length));
  const all = branches.every((id) => expanded.includes(id));
  return (
    <section className="panel overflow-hidden">
      <ListTools
        label="工作台菜单列表"
        summary="工作台目录"
        refresh={refresh}
        filtering={filtering}
        reset={() => {
          setName("");
          setStatus("all");
        }}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={filtering || !branches.length}
            onClick={() => setExpanded(all ? [] : branches)}
          >
            {all ? "全部收起" : "全部展开"}
          </Button>
        }
      >
        <SearchBox label="菜单名称" value={name} change={setName} />
        <Filter label="全部菜单状态" value={status} change={setStatus} />
      </ListTools>
      <p className="text-muted-foreground px-4 pb-3 text-xs leading-5">
        按工作台可见入口的同级顺序展示。仅列出能对应到本站虚构方案的状态和动作，未提供的项目以横线表示。
      </p>
      <div className="max-h-[60dvh] overflow-auto">
        <table className="data-table">
          <thead className="bg-background sticky top-0 z-10">
            <tr>
              <th>菜单名称</th>
              <th>图标</th>
              <th aria-sort={descending ? "descending" : "ascending"}>
                <button type="button" onClick={() => setDescending(!descending)}>
                  排序 {descending ? "↓" : "↑"}
                </button>
              </th>
              <th>权限标识</th>
              <th>组件标识</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, depth, order }) => {
              const Icon = item.icon ?? Folder;
              return (
                <tr key={item.id}>
                  <td>
                    <div className="flex items-center gap-1" style={{ paddingLeft: depth * 18 }}>
                      {item.children.length > 0 && !filtering ? (
                        <Branch
                          name={item.name}
                          open={expanded.includes(item.id)}
                          toggle={() => setExpanded(toggle(expanded, item.id))}
                        />
                      ) : (
                        <span className="size-6" />
                      )}
                      {item.name}
                    </div>
                  </td>
                  <td>{item.action ? "—" : <Icon className="size-4" aria-hidden />}</td>
                  <td>{item.action ? "—" : order}</td>
                  <td>{item.action ?? "—"}</td>
                  <td>{item.component ?? "—"}</td>
                  <td>{item.enabled === undefined ? "—" : <State enabled={item.enabled} />}</td>
                  <td />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>暂无匹配的工作台菜单</Empty>}
    </section>
  );
}
