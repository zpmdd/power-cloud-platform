import { useId, useState } from "react";

import { ChevronLeft, ChevronRight, Info } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { PageNumbers } from "../_components/page-numbers";
import { Pending } from "../_components/state";
import { ListTools, RowInfo } from "../organization/list-tools";
import { Choice } from "./asset-filters";
import type { Model } from "./assets";
import { FilterField } from "./filter-field";
import { ModelDeviceList, type ModelRow } from "./model-device-list";
import { registeredNameText, registrationFor, type SettingsResource } from "./model-registration";
import { RegistrationLabel, SettingsUnavailable } from "./model-settings-panel";

export function matchesKeyword(model: Model, keyword: string, conflict = false, registeredName?: string) {
  const text = keyword.trim().toLowerCase();
  if (model.model.toLowerCase().includes(text)) return true;
  return !conflict && [model.manufacturer, registeredName].some((name) => name?.toLowerCase().includes(text));
}

export function ModelWorkspace({
  rows,
  stationId,
  settings,
  open,
  showDevices,
  reload,
  error,
}: {
  rows?: ModelRow[];
  stationId: string;
  settings: SettingsResource;
  open: (model: Model) => void;
  showDevices: (model: string) => void;
  reload: () => void;
  error?: string;
}) {
  const [type, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const queryId = useId();
  const [size, setSize] = useState(4);
  const [page, setPage] = useState(1);
  const items = (rows ?? []).map((row) => ({
    ...row,
    setting: registrationFor(settings.data, stationId, row.model, "filtered"),
  }));
  const types = new Set(
    items.flatMap(({ model, setting }) => (setting?.status === "conflict" || !model.type ? [] : [model.type])),
  );
  if (!rows && type) types.add(type);
  const filtered = items.filter(({ model, setting }) => {
    const conflict = setting?.status === "conflict";
    return (
      (!type || (!conflict && model.type === type)) &&
      matchesKeyword(model, keyword, conflict, setting?.registeredManufacturerName)
    );
  });
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * size, current * size);
  const ids = visible.map(({ model }) => model.model);
  const selected = ids.filter((id) => checked.includes(id)).length;
  function resetPage() {
    setPage(1);
    setChecked([]);
  }
  function toggle(ids: string[], on: boolean) {
    setChecked((previous) => (on ? [...new Set([...previous, ...ids])] : previous.filter((id) => !ids.includes(id))));
  }
  // 重读时保留工具栏实例，收展状态与输入一并保留。
  const tools = (
    <fieldset
      disabled={!rows}
      className="@container min-w-0 [&_form>div]:grid [&_form>div]:grid-cols-2 [&_form>div]:@[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_76px_76px] [&_form>div>button>svg]:hidden [&_form>div>div]:col-span-2 [&_form>div>div]:@[760px]:col-span-1"
    >
      <ListTools
        label="设备型号"
        summary={
          rows ? `共 ${filtered.length} 个型号${checked.length ? ` · 已选 ${checked.length} 条` : ""}` : "型号清单"
        }
        actions={
          <RowInfo label="型号登记范围" icon={<Info />}>
            <p className="mt-2">仅列本站关联型号。工商全称为虚构登记，未经核验。登记状态只影响后续登记。</p>
          </RowInfo>
        }
        filtering={Boolean(type || keyword.trim())}
        reset={() => {
          setKeyword("");
          setType("");
          resetPage();
        }}
        onSearch={() => setPage(1)}
        refresh={() => {
          setChecked([]);
          reload();
          settings.reload();
        }}
      >
        <Choice
          label="设备类型"
          value={type}
          options={[...types].map((name) => [name, name])}
          change={(value) => {
            setType(value);
            resetPage();
          }}
        />
        <FilterField label="关键字" htmlFor={queryId}>
          <Input
            id={queryId}
            type="search"
            aria-label="关键字（型号/目录厂家/工商全称）"
            placeholder="型号或厂家"
            maxLength={100}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              resetPage();
            }}
          />
        </FilterField>
      </ListTools>
    </fieldset>
  );
  if (!rows)
    return (
      <>
        {tools}
        <Pending error={error} reload={reload} />
      </>
    );
  return (
    <>
      {tools}
      {(settings.error !== undefined || (settings.data !== undefined && items.some((row) => !row.setting))) && (
        <SettingsUnavailable settings={settings} />
      )}
      <div className="overflow-x-auto">
        <table aria-label="设备型号" className="data-table min-w-[924px] table-fixed [&_td]:px-2 [&_th]:px-2">
          <thead>
            <tr>
              <th className="w-[42px]">
                <input
                  type="checkbox"
                  aria-label="全选当前页型号"
                  checked={selected > 0 && selected === ids.length}
                  ref={(box) => {
                    if (box) box.indeterminate = selected > 0 && selected < ids.length;
                  }}
                  disabled={!ids.length}
                  onChange={(e) => toggle(ids, e.target.checked)}
                />
              </th>
              <th className="w-[15%]">型号厂家（工商）</th>
              <th>型号名称</th>
              <th>设备类型</th>
              <th>设备名称</th>
              <th>备注</th>
              <th>本站登记</th>
              <th className="w-[17%]">匹配设备 / 编号</th>
              <th className="w-[max(166px,9rem)] text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {!visible.length && (
              <tr>
                <td colSpan={9} className="text-muted-foreground text-center">
                  当前范围没有符合条件的型号
                </td>
              </tr>
            )}
            {visible.map(({ model, members, setting }) => {
              const code = model.model;
              const conflict = setting?.status === "conflict";
              return (
                <tr key={code} data-state={checked.includes(code) ? "selected" : undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`选择型号 ${code}`}
                      checked={checked.includes(code)}
                      onChange={(e) => toggle([code], e.target.checked)}
                    />
                  </td>
                  <td>
                    {registeredNameText(setting, settings)}
                    <p className="text-muted-foreground mt-1 text-xs">
                      目录厂家　{conflict ? "待核对" : model.manufacturer || "—"}
                    </p>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="font-medium text-(--series-primary) hover:underline"
                      aria-haspopup="dialog"
                      onClick={() => open(model)}
                    >
                      {code}
                    </button>
                  </td>
                  <td>{conflict ? "待核对" : model.type || "—"}</td>
                  <td>{conflict ? "待核对" : (model.productName ?? "—")}</td>
                  <td className="whitespace-pre-wrap">{conflict ? "待核对" : (model.modelNote ?? "—")}</td>
                  <td>
                    <RegistrationLabel setting={setting} settings={settings} />
                  </td>
                  <td>
                    <ModelDeviceList members={members} />
                  </td>
                  <td className="text-right">
                    <div className="flex flex-wrap items-center justify-end gap-1">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-haspopup="dialog"
                            aria-label={`查看设备型号 ${code}`}
                            onClick={() => open(model)}
                          >
                            查看
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>查看</TooltipContent>
                      </Tooltip>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-auto whitespace-normal"
                        aria-label={`查看型号 ${code} 的 ${model.deviceCount} 台设备`}
                        onClick={() => showDevices(code)}
                      >
                        查看设备（{model.deviceCount}）
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <nav
        aria-label="设备型号分页"
        className="text-muted-foreground flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3 text-(length:--work-note) tabular-nums"
      >
        <span role="status">共 {filtered.length} 条</span>
        <select
          aria-label="每页条数"
          className="bg-background h-8 rounded-md border px-2"
          value={size}
          onChange={(e) => {
            setSize(Number(e.target.value));
            setPage(1);
          }}
        >
          {[4, 10, 20, 50].map((n) => (
            <option key={n} value={n}>
              {n} 条/页
            </option>
          ))}
        </select>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="上一页"
          disabled={current === 1}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft />
        </Button>
        <PageNumbers current={current} pages={pages} onChange={setPage} />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="下一页"
          disabled={current === pages}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight />
        </Button>
        <form
          key={current}
          className="flex items-center gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(Number(new FormData(e.currentTarget).get("page")));
          }}
        >
          <Input
            name="page"
            type="number"
            min={1}
            max={pages}
            required
            defaultValue={current}
            aria-label="前往页码"
            className="h-8 w-16"
          />
          <Button size="sm" variant="outline" type="submit">
            前往
          </Button>
        </form>
      </nav>
    </>
  );
}
