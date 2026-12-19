import { WandSparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { Pair } from "./photos";
import {
  type Case,
  type Channel,
  channelName,
  channels,
  includesDevice,
  isMark,
  type Overview,
  taskName,
} from "./records";
import type { Draft } from "./submission";
import { Target } from "./viewer";

function Choice({
  label,
  value,
  options,
  change,
  disabled,
}: {
  label: string;
  value: string;
  options: [string, string][];
  change: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <span className="font-medium">{label}</span>
      <Select value={value} onValueChange={change} disabled={disabled || !options.length}>
        <SelectTrigger className="w-full min-w-0" aria-label={label}>
          <SelectValue placeholder={options.length ? `请选择${label}` : "暂无可选项"} />
        </SelectTrigger>
        <SelectContent position="popper" className="max-w-[min(28rem,85vw)]">
          {options.map(([id, name]) => (
            <SelectItem key={id} value={id} className="[overflow-wrap:anywhere] whitespace-normal">
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

type Fields = { data: Overview; draft: Draft; change: (fields: Partial<Draft>) => void; disabled: boolean };
export function Capture({
  data,
  draft,
  change,
  disabled,
  second,
  pick,
  generate,
  reserve,
}: Fields & {
  second: boolean;
  pick: (channel: Channel, file: File) => void;
  generate: () => void;
  reserve?: Pair;
}) {
  const tasks = second ? data.tasks.filter((t) => includesDevice(t, draft.deviceId)) : data.tasks;
  const current = tasks.find((t) => t.id === draft.taskId);
  const devices = current?.deviceIds
    ? current.deviceIds.flatMap((id) => data.devices.filter((d) => d.id === id))
    : data.devices;
  const duplicate =
    !second && data.items.some((item) => item.deviceId === draft.deviceId && item.taskId === draft.taskId);
  return (
    <>
      <div className="grid gap-3 @lg:grid-cols-2">
        <Choice
          label={second ? "复检任务" : "已完成任务"}
          value={draft.taskId}
          disabled={disabled}
          options={tasks.map((t) => [t.id, taskName(data, t.id)])}
          change={(taskId) => {
            const choice = tasks.find((t) => t.id === taskId);
            if (!choice) return;
            change({ taskId, deviceId: includesDevice(choice, draft.deviceId) ? draft.deviceId : "" });
          }}
        />
        <Choice
          label="设备"
          value={draft.deviceId}
          disabled={disabled || second}
          options={devices.map((d) => [d.id, `${d.name} · ${d.id}`])}
          change={(deviceId) => change({ deviceId })}
        />
      </div>
      {current?.deviceIds && (
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
          任务登记时的设备次序　{current.deviceIds.join(" → ")}
        </p>
      )}
      {duplicate && (
        <p role="alert" className="text-destructive">
          此任务的该设备已有记录，请从清单继续。
        </p>
      )}
      {second && <p className="text-muted-foreground text-xs">复检沿用首批设备，只能选择包含此设备的已完成任务。</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={generate}>
          <WandSparkles />
          {second ? "生成复检双图" : "一键生成四张虚构示意图"}
        </Button>
        <p className="text-muted-foreground text-xs">
          生成会替换本次待选图。仅限已对齐的虚构 PNG、JPEG，每张不超过 512 KiB，四图内容须不同。
        </p>
      </div>
      <div className="grid min-w-0 items-start gap-3 @lg:grid-cols-2">
        {channels.map((key) => {
          const selected = draft.photos[key];
          return (
            <div className="min-w-0 space-y-2" key={key}>
              <label className="block space-y-1" htmlFor={`imagery-${key}`}>
                {channelName[key]}
                <Input
                  id={`imagery-${key}`}
                  type="file"
                  accept="image/png,image/jpeg"
                  disabled={disabled}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) pick(key, file);
                  }}
                />
              </label>
              {selected && (
                <>
                  <Target label={`待上传${channelName[key]}`} url={selected.dataUrl} />
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span>
                      {selected.name} · {selected.size} 字节
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => change({ photos: { ...draft.photos, [key]: undefined } })}
                    >
                      移除
                    </Button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
      {!second && reserve && (
        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer">另两张预留给复检，只在本页保留。本次仅提交首批两图。</summary>
          <div className="mt-2 grid grid-cols-2 gap-3">
            {channels.map((k) => (
              <Target key={k} label={`预留复检${channelName[k]}`} url={reserve[k].dataUrl} />
            ))}
          </div>
        </details>
      )}
    </>
  );
}

export function Judgment({ data, draft, change, disabled, row }: Fields & { row: Case }) {
  const initial = row.history.filter(isMark)[0];
  const type = data.devices.find((d) => d.id === row.deviceId)?.type;
  const categories = data.categories.filter((c) => c.deviceType === type);
  const selected = categories.find((c) => c.id === draft.categoryId && c.version === draft.categoryVersion);
  return (
    <>
      {initial && (
        <Button
          size="sm"
          variant="outline"
          className="w-fit"
          disabled={disabled}
          onClick={() => change({ point: { x: initial.x, y: initial.y } })}
        >
          沿用初判位置
        </Button>
      )}
      <Choice
        label={initial ? "复检结论" : "初判结论"}
        value={draft.finding}
        disabled={disabled}
        options={[
          ["clear", "正常"],
          ["abnormal", "异常"],
        ]}
        change={(v) => change({ finding: v === "clear" ? "clear" : "abnormal" })}
      />
      {initial && draft.finding === "abnormal" && (
        <>
          <Choice
            label="缺陷类别"
            value={selected?.id ?? ""}
            disabled={disabled}
            options={categories.map((c) => [c.id, `${c.name} · ${c.id} · V${c.version}`])}
            change={(id) => change({ categoryId: id, categoryVersion: categories.find((c) => c.id === id)?.version })}
          />
          {!categories.length && <p role="alert">本站暂无适用于{type}的启用类别，请维护类别后重读。</p>}
          {!selected && draft.categoryId && <p role="alert">类别或版本已变化，请重新选择。</p>}
        </>
      )}
    </>
  );
}
