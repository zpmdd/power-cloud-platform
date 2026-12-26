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
import { catalogOrder, groupOrder, sampleActions } from "./organization-view";

type Item = {
  id: string;
  name: string;
  children: Item[];
  icon?: LucideIcon;
  component?: string;
  enabled?: boolean;
  action?: string;
  order?: number;
  sample?: boolean;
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
  const system: Item = { id: "system", name: "系统功能管理", order: 0, children: [] };
  const production: Item = { id: "production", name: "生产管理", order: 1, children: [] };
  for (const entry of businessEntries) {
    if (entry.key === "home") continue;
    const component = `${entry.section}/${entry.key}`;
    const page = available.find((item) => item.id === entry.section || item.id === component);
    if (!page) continue;
    const root = entry.group === "系统管理" ? system : production;
    let parent = root;
    if (entry.group) {
      const group = root.children.find((item) => item.id === entry.group);
      parent = group ?? { id: entry.group, name: entry.group, order: groupOrder[entry.group], children: [] };
      if (!group) root.children.push(parent);
    }
    const node = nodes.find((item) => item.component === component || item.component === entry.key);
    const samples: Item[] = node
      ? (sampleActions[entry.key] ?? []).map((name, index) => ({
          id: `${entry.key}/sample/${index}`,
          name,
          order: index + 1,
          sample: true,
          children: [],
        }))
      : [];
    parent.children.push({
      id: entry.key,
      name: entry.title,
      order: catalogOrder(entry),
      icon: page.icon,
      component: node?.component ?? entry.section,
      enabled: node?.enabled,
      children: [
        ...samples,
        ...Object.entries(node?.actions ?? {}).map(([action, label]) => ({
          id: `${entry.key}/${action}`,
          name: label,
          action,
          children: [],
        })),
      ],
    });
    if (entry.key === "inspection-plans") {
      parent.children.push({
        id: "inactive-plan",
        name: "巡检类方案",
        order: catalogOrder(entry),
        enabled: false,
        sample: true,
        children: [],
      });
    }
  }

  const branches: string[] = [];
  type Row = { item: Item; depth: number };
  function visible(items: Item[], depth = 0, parentMatches = false): Row[] {
    const ordered = items.map((item) => ({ item, depth }));
    if (descending) ordered.sort((a, b) => (b.item.order ?? -1) - (a.item.order ?? -1));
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
        保留目录原排序。标有“示例”的配置只供查看，不授予权限，不产生操作入口。本站虚构方案另列实际动作，未提供的项目显示横线。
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
            {rows.map(({ item, depth }) => {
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
                      {item.sample && <span className="text-muted-foreground text-xs">示例</span>}
                    </div>
                  </td>
                  <td>{item.action || item.sample ? "—" : <Icon className="size-4" aria-hidden />}</td>
                  <td>{item.order ?? "—"}</td>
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
