import { useRef, useState } from "react";

import { Camera, Info, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import type { DeviceDetail, InspectionObject } from "@/lib/power";

import { useStation } from "../_components/scope";
import { RowInfo } from "../organization/list-tools";
import {
  type CheckItem,
  displayTypes,
  type EditorActions,
  inputTypes,
  OrderButtons,
  objectKey,
  objectLabel,
  Picker,
  SaveDialog,
  type Standard,
} from "./shared";

type DraftItem = { key: number; item: CheckItem };
export type ProjectFocus = "add" | { index: number; remove?: boolean };
export type StandardEdit = { mode: "new" } | { mode: "edit" | "copy"; source: Standard; focus?: ProjectFocus };

const types = { ...displayTypes, ...inputTypes };
const controls = { check: "multiChoice", dropdown: "choice" } as const;

function blank(): CheckItem {
  return { target: "", name: "", standard: "", method: "", inputType: "choice", options: [], example: "" };
}

function invalidExample(item: CheckItem) {
  if (item.inputType !== "number" || !item.example) return false;
  const value = item.example.trim();
  return value !== "" && !/^-?[0-9]{1,12}(?:\.[0-9]{1,6})?$/.test(value);
}

function Fields({
  row,
  objects,
  update,
}: {
  row: DraftItem;
  objects?: Map<string, InspectionObject>;
  update: (patch: Partial<CheckItem>) => void;
}) {
  const { item, key } = row;
  const prefix = `inspection-${key}-`;
  const owner = item.inspectionObject;
  const ownerKey = objectKey(owner);
  const stale = owner && objects?.get(ownerKey)?.name !== owner.name;
  const multi = item.inputType === "multiChoice";
  const choice = item.inputType === "choice" || multi;
  const numeric = item.inputType === "number";
  const example = numeric ? "例如 -12.5" : undefined;
  const invalid = invalidExample(item);
  const options = [...new Set(item.options.map((option) => option.trim()).filter(Boolean))];
  const examples = item.example ? item.example.split("、") : [];
  const canPick =
    options.length >= 2 &&
    (multi ? examples.every((option) => options.includes(option)) : !item.example || options.includes(item.example));
  return (
    <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
      {(
        [
          ["target", "巡视对象"],
          ["name", "填报项名称"],
          ["standard", "巡视标准"],
          ["method", "巡视方法"],
        ] as const
      ).map(([field, label]) => (
        <div className="grid min-w-0 gap-1.5" key={field}>
          <Label htmlFor={prefix + field}>{label}</Label>
          <Input
            id={prefix + field}
            required
            maxLength={field === "target" || field === "name" ? 80 : 300}
            value={item[field]}
            onChange={(event) => update({ [field]: event.target.value })}
          />
        </div>
      ))}
      <div className="grid min-w-0 gap-1.5 sm:col-span-2">
        <span className="text-sm leading-none font-medium">所属设备或区域（可选）</span>
        {objects ? (
          <Picker
            label={`所属设备或区域 · ${item.name || item.target || "当前项"}`}
            value={stale ? "previous" : ownerKey || "none"}
            options={{
              none: "未归属",
              ...(stale ? { previous: `原归属 · ${objectLabel(owner)}` } : {}),
              ...Object.fromEntries([...objects].map(([id, object]) => [id, objectLabel(object)])),
            }}
            change={(id) => {
              if (id !== "previous") update({ inspectionObject: objects.get(id) });
            }}
          />
        ) : (
          <p className="text-muted-foreground text-xs">正在加载本站设备…</p>
        )}
        {objects && stale && (
          <p role="alert" className="text-destructive text-sm">
            原归属暂不在可选范围，请核对后重新选择或改为未归属。
          </p>
        )}
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <Label htmlFor={`${prefix}project`}>巡视项目</Label>
        <Input
          id={`${prefix}project`}
          value={item.project ?? item.name}
          maxLength={80}
          placeholder="直接归入巡视对象"
          onChange={(event) => update({ project: event.target.value })}
        />
      </div>
      <div className="grid min-w-0 content-start gap-1.5">
        <span className="text-sm leading-none font-medium">
          填报类型{item.displayType && ` · ${inputTypes[item.inputType]}`}
        </span>
        <Picker
          label="填报类型"
          value={item.displayType ?? item.inputType}
          options={types}
          change={(value) => {
            const displayType = value === "check" || value === "dropdown" ? value : undefined;
            const inputType = displayType ? controls[displayType] : (value as CheckItem["inputType"]);
            update({
              inputType,
              displayType,
              options: inputType === "choice" || inputType === "multiChoice" ? item.options : [],
              example: inputType === item.inputType ? item.example : "",
            });
          }}
        />
      </div>
      <label className="flex items-center gap-2 self-center text-sm">
        <input
          className="accent-primary size-4"
          type="checkbox"
          checked={!!item.photoMark}
          onChange={(event) => update({ photoMark: event.target.checked || undefined })}
        />
        <Camera className="size-4" />
        显示相机标识（仅提示）
      </label>
      {item.displayType === "check" && canPick && (
        <fieldset className="space-y-1.5">
          <legend className="font-medium">填写示例（可选）</legend>
          <div className="flex flex-wrap gap-2">
            {options.map((option) => (
              <label key={option} className="inline-flex items-center gap-1 [overflow-wrap:anywhere]">
                <input
                  type="checkbox"
                  className="accent-primary size-4 shrink-0"
                  checked={examples.includes(option)}
                  onChange={(event) => {
                    const next = event.target.checked ? [...examples, option] : examples.filter((v) => v !== option);
                    update({ example: next.join("、") });
                  }}
                />
                {option}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {item.displayType === "dropdown" && canPick && (
        <div className="grid min-w-0 content-start gap-1.5">
          <span className="text-sm leading-none font-medium">填写示例（可选）</span>
          <Picker
            label="填写示例"
            value={String(options.indexOf(item.example))}
            options={{ "-1": "不填写示例", ...Object.fromEntries(options.entries()) }}
            change={(index) => update({ example: options[Number(index)] ?? "" })}
          />
        </div>
      )}
      {(!item.displayType || !canPick) && (
        <div className="grid min-w-0 content-start gap-1.5">
          <Label htmlFor={`${prefix}example`}>填写示例（可选）</Label>
          <Input
            id={`${prefix}example`}
            value={item.example}
            maxLength={numeric ? undefined : 160}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${prefix}number-hint` : undefined}
            placeholder={multi ? "多个选项用顿号分隔" : example}
            onChange={(event) => update({ example: event.target.value })}
          />
          {invalid && (
            <p id={`${prefix}number-hint`} role="alert" className="text-destructive text-sm">
              请重新填写或留空。可带负号，整数 1 至 12 位，小数 1 至 6 位，不支持科学计数法。
            </p>
          )}
        </div>
      )}
      {choice && (
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${prefix}options`}>填报选项（每行一项，共 2 至 12 项）</Label>
          <Textarea
            id={`${prefix}options`}
            required
            maxLength={395}
            className="max-h-44"
            value={item.options.join("\n")}
            onChange={(event) => update({ options: event.target.value.split("\n") })}
            placeholder={"一致\n不一致"}
          />
        </div>
      )}
    </div>
  );
}

export function StandardEditor({
  edit,
  deviceTypes,
  ...actions
}: EditorActions & { edit: StandardEdit; deviceTypes: string[] }) {
  const source = edit.mode === "new" ? undefined : edit.source;
  const current = edit.mode === "edit" ? edit.source : undefined;
  const title = { new: "新建标准", copy: "复制标准草稿", edit: "维护标准" }[edit.mode];
  const [name, setName] = useState(
    edit.mode === "copy" ? `${edit.source.name.slice(0, 76)}（副本）` : (source?.name ?? ""),
  );
  const [groupName, setGroupName] = useState(source?.groupName ?? "");
  const [inspectionType, setInspectionType] = useState(source?.inspectionType ?? "日常巡检");
  const [areas, setAreas] = useState(source?.inspectionAreas?.join("\n") ?? "");
  const regional = inspectionType.trim() === "区域";
  const [deviceType, setDeviceType] = useState(source?.deviceType ?? deviceTypes[0]);
  const { role, station } = useStation();
  const devices = useResource<DeviceDetail[]>(role, regional ? null : stationPath(station.id, "devices"));
  const areaNames = regional
    ? areas
        .split("\n")
        .map((name) => name.trim())
        .filter(Boolean)
    : undefined;
  const choices: InspectionObject[] = areaNames
    ? areaNames.map((name) => ({ kind: "area", name }))
    : (devices.data ?? [])
        .filter((device) => device.stationId === station.id && device.type === deviceType)
        .map(({ id, name }) => ({ kind: "device", id, name }));
  const objects = new Map(choices.map((choice) => [objectKey(choice), choice]));
  const [order, setOrder] = useState(String(source?.sortOrder ?? 10));
  const focus = edit.mode === "edit" ? edit.focus : undefined;
  const [rows, setRows] = useState<DraftItem[]>(() => {
    const initial = source?.items.map((item, key) => ({ key, item })) ?? [];
    if (focus === "add" && initial.length < 30) initial.push({ key: initial.length, item: blank() });
    return initial;
  });
  const target = focus === "add" ? { index: source?.items.length ?? 0, remove: false } : focus;
  const nextKey = useRef(rows.length);
  const invalidIndex = rows.findIndex(({ item }) => invalidExample(item));
  const unmatched = rows.some(
    ({ item: { inspectionObject: owner } }) => owner && objects.get(objectKey(owner))?.name !== owner.name,
  );
  const body = {
    name: name.trim(),
    groupName: groupName.trim() || (current?.groupName ? "" : undefined),
    inspectionType: inspectionType.trim(),
    inspectionAreas: areaNames,
    deviceType,
    sortOrder: Number(order),
    items: rows.map(({ item }) => item),
    version: current?.version,
  };

  return (
    <SaveDialog
      {...actions}
      title={title}
      initialFocusId={target ? `inspection-${target.index}-${target.remove ? "remove" : "target"}` : "standard-name"}
      body={body}
      rawFields={{ name, groupName, inspectionType, inspectionAreas: areas, sortOrder: order }}
      canSave={Boolean(deviceType) && invalidIndex === -1 && !unmatched}
      path={current ? `standards/${current.id}` : "standards"}
      detail={
        <>
          {edit.mode === "copy" && `复制自 V${edit.source.version}，另存为新标准，原标准和引用不变。`}
          {edit.mode === "edit" && `当前 V${edit.source.version}，保存后方案仍引用原版本。`}
          {target?.remove && " 移除项目在保存后生效。"}
          {invalidIndex >= 0 && (
            <button
              type="button"
              className="text-destructive underline underline-offset-2"
              onClick={() => document.getElementById(`inspection-${rows[invalidIndex].key}-example`)?.focus()}
            >
              第 {invalidIndex + 1} 项数值示例有误，请重新填写或留空。
            </button>
          )}
        </>
      }
    >
      <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
        <div className="grid min-w-0 content-start gap-1.5">
          <Label htmlFor="standard-name">标准名称</Label>
          <Input
            id="standard-name"
            value={name}
            required
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <Label htmlFor="standard-order">排序号</Label>
          <Input
            id="standard-order"
            type="number"
            min={0}
            max={9999}
            step={1}
            required
            value={order}
            onChange={(event) => setOrder(event.target.value)}
          />
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <span className="text-sm leading-none font-medium">适用设备类型</span>
          <Picker
            label="适用设备类型"
            value={deviceType}
            options={Object.fromEntries(deviceTypes.map((kind) => [kind, kind]))}
            change={setDeviceType}
          />
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <Label htmlFor="inspection-type">巡检类型</Label>
          <Input
            id="inspection-type"
            list="inspection-types"
            required
            value={inspectionType}
            maxLength={32}
            onChange={(event) => setInspectionType(event.target.value)}
          />
          <datalist id="inspection-types">
            <option value="区域" />
            <option value="设备" />
          </datalist>
        </div>
        {regional && (
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="inspection-areas">巡检区域（每行一个，最多 100 个）</Label>
            <Textarea
              id="inspection-areas"
              rows={3}
              value={areas}
              placeholder="按巡视顺序填写，选填"
              onChange={(event) => setAreas(event.target.value)}
            />
          </div>
        )}
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="standard-group">标准分组（可选）</Label>
          <Input
            id="standard-group"
            value={groupName}
            maxLength={80}
            placeholder="留空时按适用设备类型分组"
            onChange={(event) => setGroupName(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="font-medium">
          巡视项目 · {rows.length} / 30{" "}
          <RowInfo label="项目归属和填报格式" icon={<Info aria-hidden />}>
            {edit.mode === "new" && <p>可先保存空框架，添加巡视项目后才能供方案引用。</p>}
            <p>归属不改变派单范围。项目默认用填报项名称，清空后直接归入巡视对象。</p>
            <p>
              选项不可重复，单项不超过 32 字且不含顿号。数值可带负号，整数部分 1 至 12 位，小数部分可选 1 至 6
              位，不支持科学计数法。
            </p>
          </RowInfo>
        </h3>
        {devices.error && (
          <p role="alert" className="text-destructive text-sm">
            可选设备未加载。{devices.error}
          </p>
        )}
        {rows.map((row, index) => (
          <fieldset key={row.key} className="min-w-0 space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-(--series-primary)">第 {index + 1} 项</span>
              <OrderButtons
                removeId={`inspection-${row.key}-remove`}
                label={`第 ${index + 1} 项`}
                rows={rows}
                index={index}
                update={setRows}
              />
            </div>
            <Fields
              row={row}
              objects={regional || devices.data || devices.error ? objects : undefined}
              update={(patch) =>
                setRows(
                  rows.map((entry) =>
                    entry.key === row.key ? { ...entry, item: { ...entry.item, ...patch } } : entry,
                  ),
                )
              }
            />
          </fieldset>
        ))}
        <Button
          type="button"
          data-add-project=""
          variant="outline"
          disabled={rows.length >= 30}
          onClick={() => {
            const key = nextKey.current++;
            setRows([...rows, { key, item: blank() }]);
            requestAnimationFrame(() => document.getElementById(`inspection-${key}-target`)?.focus());
          }}
        >
          <Plus />
          新增项目
        </Button>
      </div>
    </SaveDialog>
  );
}
