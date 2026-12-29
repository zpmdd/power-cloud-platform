import { useId, useState } from "react";

import { ChevronRight, Factory, Folder, Layers, LayoutGrid, Search } from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { stationOptions } from "@/lib/station-options";

import { useStation } from "../_components/scope";
import { type Area, type AssetType, emptyFilters, type Filters, flattenAreas, type ModelClass } from "./assets";
import { classLabels } from "./class-catalog";
import { ClassPicker } from "./class-picker";
import { FilterField, filterGrid } from "./filter-field";
import { StationDirectory } from "./station-directory";

type AreaProps = { root: Area; selected: string; choose: (id: string) => void };

function deviceCount(root: Area) {
  const nodes = flattenAreas(root);
  if (nodes.some((node) => !Array.isArray(node.deviceIds))) return root.deviceCount;
  return new Set(nodes.flatMap((node) => node.deviceIds)).size;
}

function Branch({ root, selected, choose, top = false }: AreaProps & { top?: boolean }) {
  const [expanded, setExpanded] = useState(true);
  const childrenId = useId();
  const parent = root.children.length > 0;
  const name = top ? "全站" : root.name;
  return (
    <li>
      <div className="flex items-center gap-1">
        {parent ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`${expanded ? "折叠" : "展开"}${name}`}
            aria-expanded={expanded}
            aria-controls={childrenId}
            onClick={() => setExpanded((open) => !open)}
          >
            <ChevronRight className={expanded ? "rotate-90" : ""} />
          </Button>
        ) : (
          <Folder aria-hidden className="text-muted-foreground mx-1.5 size-4 shrink-0" />
        )}
        <button
          type="button"
          aria-pressed={root.id === selected}
          onClick={() => choose(root.id)}
          className="hover:bg-muted flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left text-[0.8125rem] aria-pressed:bg-(--series-primary)/10 aria-pressed:font-medium aria-pressed:text-(--series-primary)"
        >
          {top && <Factory className="size-4 shrink-0" />}
          <span className="flex-1 [overflow-wrap:anywhere]">{name}</span>
          <span className="text-xs tabular-nums">{deviceCount(root)}</span>
        </button>
      </div>
      {parent && (
        <ul id={childrenId} hidden={!expanded} className="ml-3.5 space-y-0.5 border-l pl-1">
          {root.children.map((child) => (
            <Branch key={child.id} root={child} selected={selected} choose={choose} />
          ))}
        </ul>
      )}
    </li>
  );
}

function AssetStationPicker({ blocked }: { blocked?: string }) {
  const { station, stations, update } = useStation();
  const { sites, label: name, selectable } = stationOptions(stations);
  const noticeId = useId();
  return (
    <div className="min-w-0 flex-1 basis-40 space-y-1.5">
      <Select
        value={station.id}
        disabled={Boolean(blocked) || sites.length < 2}
        onValueChange={(id) => {
          if (blocked || id === station.id || !selectable(id)) return;
          update({ stationId: id });
        }}
      >
        <SelectTrigger
          aria-label="切换台账站点"
          aria-describedby={blocked ? noticeId : undefined}
          title={blocked ?? name(station)}
          className="w-full min-w-0"
        >
          <Factory />
          <SelectValue>
            <span className="truncate">{name(station)}</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" collisionPadding={8} className="max-w-[min(26rem,90vw)]">
          <div className="text-muted-foreground px-2 py-1.5 text-xs">工作台授权站点 · {sites.length}</div>
          {sites.map((site) => (
            <SelectItem
              key={site.id}
              value={site.id}
              disabled={!selectable(site.id)}
              title={name(site)}
              className="[overflow-wrap:anywhere]"
            >
              {name(site)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {blocked && (
        <p role="status" id={noticeId} className="text-muted-foreground text-xs leading-relaxed">
          {blocked}
        </p>
      )}
    </div>
  );
}

export function AreaTree({
  blocked,
  directoryTitle,
  ...props
}: AreaProps & { blocked?: string; directoryTitle?: string }) {
  const active = flattenAreas(props.root).find((area) => area.id === props.selected);
  const branches = (
    <ul>
      <Branch key={props.root.id} {...props} top />
    </ul>
  );
  return (
    <aside className="panel min-w-0 self-start p-3">
      <div className="flex flex-wrap items-start gap-2">
        <AssetStationPicker blocked={blocked} />
        <AreaPicker {...props} />
      </div>
      <StationDirectory
        blocked={blocked}
        title={directoryTitle}
        onCurrent={directoryTitle ? () => props.choose(props.root.id) : undefined}
      >
        {directoryTitle && branches}
      </StationDirectory>
      <div className="mt-3 hidden border-t pt-3 @5xl:block">
        {!directoryTitle && (
          <>
            <h2 className="panel-title flex items-center gap-2 px-2 pb-3">
              <LayoutGrid className="size-4" />
              站内区域
            </h2>
            {branches}
          </>
        )}
        <div className="text-muted-foreground mt-3 space-y-1 border-t px-2 pt-3 text-xs">
          <p role="status">当前区域 · {active === props.root ? "全站" : (active?.name ?? "未找到")}</p>
          <p>设备数包含下级区域</p>
        </div>
      </div>
    </aside>
  );
}

function AreaPicker({ root, selected, choose }: AreaProps) {
  return (
    <Select value={selected} onValueChange={choose}>
      <SelectTrigger className="max-w-full @5xl:hidden" aria-label="站内区域">
        <LayoutGrid />
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {flattenAreas(root).map((area) => (
          <SelectItem key={area.id} value={area.id}>
            {area === root ? "全站" : area.name} · {deviceCount(area)} 台
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ClassTree({
  classes,
  selected,
  choose,
}: {
  classes: ModelClass[];
  selected: string;
  choose: (id: string) => void;
}) {
  const active = classes.find((item) => item.id === selected);
  const display = classLabels(classes);
  const branch = active?.parentId ?? active?.id;
  const row =
    "flex w-full items-center gap-1.5 rounded-md px-2 py-2 text-left text-[0.8125rem] hover:bg-muted aria-pressed:bg-(--series-primary)/10 aria-pressed:font-medium aria-pressed:text-(--series-primary)";
  return (
    <aside className="panel p-3">
      <h2 className="panel-title flex items-center gap-2 px-2 pt-1 pb-3">
        <Layers className="size-4" />
        模型分类
      </h2>
      <button type="button" className={row} aria-pressed={!selected} onClick={() => choose("")}>
        全部分类
      </button>
      <ul>
        {classes
          .filter((item) => item.parentId === null)
          .map((root) => (
            <li key={root.id}>
              <button
                type="button"
                className={row}
                aria-pressed={root.id === selected}
                aria-expanded={branch === root.id}
                onClick={() => choose(root.id === selected ? "" : root.id)}
              >
                <ChevronRight className={branch === root.id ? "size-3.5 rotate-90" : "size-3.5"} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere] whitespace-pre-wrap">{display(root)}</span>
              </button>
              {branch === root.id && (
                <ul className="ml-4 space-y-0.5 border-l pl-1.5">
                  {classes
                    .filter((item) => item.parentId === root.id)
                    .map((child) => (
                      <li key={child.id}>
                        <button
                          type="button"
                          className={row}
                          aria-pressed={selected === child.id}
                          onClick={() => choose(child.id)}
                        >
                          <span className="min-w-0 flex-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
                            {display(child)}
                          </span>
                          {child.custom && (
                            <span className="text-muted-foreground shrink-0 text-[0.6875rem]">自建</span>
                          )}
                        </button>
                      </li>
                    ))}
                </ul>
              )}
            </li>
          ))}
      </ul>
      <p className="text-muted-foreground mt-3 border-t px-2 pt-3 text-xs">父分类包含下级设备</p>
    </aside>
  );
}

export function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (next: string) => void;
}) {
  return (
    <FilterField label={label}>
      <Select value={value || "*"} onValueChange={(next) => change(next === "*" ? "" : next)}>
        <SelectTrigger aria-label={label} className="max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" collisionPadding={8}>
          <SelectItem value="*">全部{label}</SelectItem>
          {options.map(([id, name]) => (
            <SelectItem key={id} value={id} className="[overflow-wrap:anywhere] whitespace-normal">
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FilterField>
  );
}

export function Keyword({ label, value, change }: { label: string; value: string; change: (text: string) => void }) {
  return (
    <FilterField label="关键字">
      <InputGroup className="h-[36px] min-w-0">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label={label}
          placeholder={label}
          maxLength={100}
          value={value}
          onChange={(event) => change(event.target.value)}
        />
      </InputGroup>
    </FilterField>
  );
}

export function AssetFilters({
  filters,
  types,
  classes,
  change,
}: {
  filters: Filters;
  types: Pick<AssetType, "type" | "models">[];
  classes: ModelClass[];
  change: (filters: Filters) => void;
}) {
  const modelPage = useBusinessView() === "models";
  const models = Array.from(
    new Set(types.filter((group) => !filters.type || group.type === filters.type).flatMap((group) => group.models)),
  );
  const controls = (
    <div className="@container p-4">
      <div className={filterGrid}>
        <Keyword
          label={classes.length ? "编号、间隔编码、名称、型号或厂家" : "编号、名称、型号或厂家"}
          value={filters.q}
          change={(q) => change({ ...filters, q })}
        />
        {classes.length > 0 && (
          <div className="max-w-full min-w-0 @5xl/assets:hidden">
            <FilterField label="模型分类">
              <ClassPicker
                label="模型分类"
                value={filters.modelClassId}
                filter
                catalog={classes}
                change={(modelClassId) => change({ ...filters, modelClassId })}
              />
            </FilterField>
          </div>
        )}
        <Choice
          label="类型"
          value={filters.type}
          options={types.map((group) => [group.type, group.type])}
          change={(type) => change({ ...filters, type, model: "" })}
        />
        <Choice
          label="型号"
          value={filters.model}
          options={models.map((model) => [model, model])}
          change={(model) => change({ ...filters, model })}
        />
        <Choice
          label="状态"
          value={filters.status}
          options={[
            ["normal", "正常"],
            ["warning", "告警"],
          ]}
          change={(status) => change({ ...filters, status })}
        />
        <Choice
          label="标注"
          value={filters.marking}
          options={[
            ["marked", "已标注"],
            ["unmarked", "未标注"],
          ]}
          change={(marking) => change({ ...filters, marking })}
        />
        <Choice
          label="锁定状态"
          value={filters.locked}
          options={[
            ["true", "已锁定"],
            ["false", "未锁定"],
          ]}
          change={(locked) => change({ ...filters, locked })}
        />
        <Button
          variant="outline"
          size="sm"
          className="h-[36px] min-w-[76px] justify-self-end text-(length:--work-body)"
          disabled={!Object.values(filters).some(Boolean)}
          onClick={() => change(emptyFilters)}
        >
          重置
        </Button>
      </div>
    </div>
  );
  if (!modelPage) return controls;
  return (
    <details className="border-b text-sm">
      <summary className="cursor-pointer px-4 py-2">
        设备范围筛选 · {Object.values(filters).some(Boolean) ? "已限定设备范围" : "当前区域全部设备"}
      </summary>
      {controls}
    </details>
  );
}
