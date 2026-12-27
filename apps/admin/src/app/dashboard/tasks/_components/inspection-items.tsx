import { memo, useId, useRef } from "react";

import { Check, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { InspectionItem } from "@/lib/power";

import { FillKind, objectLabel, projectName } from "../../standards/shared";
import { answerText, type checkItems, type Value } from "./answers";

export function inspectionLabel(item: InspectionItem) {
  const project = projectName(item);
  const label =
    project && project !== item.name ? `${item.target} · ${project} · ${item.name}` : `${item.target} · ${item.name}`;
  return item.inspectionObject || item.inspectionAreas?.length
    ? `${objectLabel(item.inspectionObject)} · ${label}`
    : label;
}

type Change = (id: string, value: Value) => void;
type FieldProps = {
  item: InspectionItem;
  value?: Value;
  error?: string;
  disabled: boolean;
  change: Change;
};

function Field({ item, value, error, disabled, change }: FieldProps) {
  const id = useId();
  const invalid = value !== undefined && Boolean(error);
  const props = {
    disabled,
    required: true,
    "aria-label": inspectionLabel(item),
    "aria-invalid": invalid,
    "aria-describedby": invalid ? id : undefined,
  };
  const text = typeof value === "string" ? value : "";
  const dropdown = item.inputType === "choice" && item.displayType === "dropdown";
  const multiple = item.inputType === "multiChoice";
  const selected = Array.isArray(value) ? value : [];
  return (
    <div className="min-w-0 space-y-1.5">
      {item.inputType === "text" && (
        <Textarea
          {...props}
          rows={2}
          value={text}
          placeholder="填写检查情况，最多 300 字"
          onChange={(event) => change(item.id, event.target.value)}
        />
      )}
      {item.inputType === "number" && (
        <Input
          {...props}
          inputMode="decimal"
          value={text}
          placeholder="整数最多 12 位，小数最多 6 位"
          onChange={(event) => change(item.id, event.target.value)}
        />
      )}
      {dropdown && (
        <select
          {...props}
          value={text}
          className="bg-background text-foreground h-9 w-full min-w-0 rounded-md border px-2 text-sm"
          onChange={(event) => change(item.id, event.currentTarget.value)}
        >
          <option value="" disabled>
            请选择
          </option>
          {item.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
      {((item.inputType === "choice" && !dropdown) || multiple) && (
        <fieldset
          disabled={disabled}
          aria-describedby={props["aria-describedby"]}
          className="flex min-w-0 flex-wrap gap-2"
        >
          <legend className="sr-only">
            {props["aria-label"]}（{multiple ? "至少选一项" : "单选"}）
          </legend>
          {item.options.map((option) => (
            <label
              key={option}
              className="inline-flex max-w-full cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[0.8125rem] has-checked:border-(--series-primary) has-checked:bg-blue-500/5 has-disabled:cursor-default has-disabled:opacity-60"
            >
              <input
                type={multiple ? "checkbox" : "radio"}
                name={id}
                value={option}
                required={!multiple}
                className="size-4 shrink-0 accent-(--series-primary)"
                checked={multiple ? selected.includes(option) : text === option}
                onChange={(event) => {
                  if (!multiple) return change(item.id, option);
                  change(item.id, event.target.checked ? [...selected, option] : selected.filter((v) => v !== option));
                }}
              />
              <span className="min-w-0">{option}</span>
            </label>
          ))}
        </fieldset>
      )}
      {invalid && (
        <p id={id} className="text-destructive text-xs">
          {error}
        </p>
      )}
      {item.example && <p className="text-muted-foreground text-xs">示例 · {item.example}</p>}
    </div>
  );
}

const Item = memo(function Item({
  item,
  value,
  error,
  position,
  disabled,
  change,
}: Omit<FieldProps, "change"> & { position: number; change?: Change }) {
  return (
    <li
      data-incomplete={Boolean(error)}
      className="grid min-w-0 scroll-mt-24 gap-2 px-3 py-3.5 [overflow-wrap:anywhere] @2xl:grid-cols-[1.2fr_1fr] @2xl:gap-5"
    >
      <div className="min-w-0 space-y-1">
        <h4 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          <span>
            {position}. {inspectionLabel(item)}
          </span>
          <span className="text-muted-foreground text-xs font-normal">
            <FillKind item={item} />
          </span>
          {!error && <Check aria-label="已填" className="size-4 text-(--series-secondary)" />}
        </h4>
        <div className="space-y-0.5 text-[0.8125rem] leading-relaxed text-(--axis-ink)">
          <p>标准 · {item.standard}</p>
          <p>方法 · {item.method}</p>
        </div>
      </div>
      {change ? (
        <Field item={item} value={value} error={error} disabled={disabled} change={change} />
      ) : (
        <p className="font-medium whitespace-pre-wrap text-(--series-primary)">{answerText(value)}</p>
      )}
    </li>
  );
});

export function InspectionItems({
  inspection,
  disabled,
  change,
}: {
  inspection: ReturnType<typeof checkItems>;
  disabled: boolean;
  change?: Change;
}) {
  const { groups, total, remaining } = inspection;
  const list = useRef<HTMLDivElement>(null);

  function locateIncomplete() {
    const row = list.current?.querySelector<HTMLElement>('[data-incomplete="true"]');
    const group = row?.closest("details");
    if (group) group.open = true;
    row?.querySelector<HTMLElement>("input, textarea, select")?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "center" });
  }

  return (
    <div className="@container space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="panel-title">巡检项目</h3>
        <span className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
          已填 {total - remaining} / {total} 项{change && " · 全部必填"}
        </span>
        <progress
          aria-label="填报进度"
          value={total - remaining}
          max={total}
          className="h-1.5 w-20 accent-(--series-secondary)"
        />
      </div>
      <div ref={list} className="divide-y overflow-hidden rounded-lg border">
        {groups.map(({ standard, rows, complete }, index) => (
          <details key={standard.id} open={index === 0 || total <= 6} className="group">
            <summary className="bg-muted/40 flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5">
              <ChevronDown className="text-muted-foreground size-4 shrink-0 -rotate-90 group-open:rotate-0" />
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{standard.standardName}</span>
              <span className="text-xs font-medium text-(--series-primary)">V{standard.standardVersion}</span>
              <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                {complete} / {rows.length} 项
              </span>
            </summary>
            <ol className="divide-y border-t">
              {rows.map((row) => (
                <Item key={row.item.id} {...row} change={change} disabled={disabled} />
              ))}
            </ol>
          </details>
        ))}
      </div>
      {change && remaining > 0 && (
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={locateIncomplete}>
          还有 {remaining} 项未完成，定位下一项
        </Button>
      )}
    </div>
  );
}
